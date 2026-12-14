import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadWorkflowOrThrow } from '../workflow/loader.js';
import type { WorkflowRegistry } from '../workflow/registry.js';
import { HOOK_EVENTS, type HookEvent, type Phase, type Workflow } from '../workflow/schema.js';
import type { RunStore } from '../store/run-store.js';
import type { PhaseState, RunProject, RunState, TaskReport } from '../store/types.js';
import type { Worktrees } from '../git/worktree.js';
import type { Requirement, Task } from '../spec/coverage.js';
import { designWithDeviations, digestStats, type DigestArtifact, type ImplementationArtifact } from '../spec/digest.js';
import { filesOutsideDesign } from '../spec/deviations.js';
import { ProjectConfigError, resolveCommands, usesProjectCommands } from '../project/project.js';
import { decideReview, DEFAULT_THRESHOLD, reviewerPhase, type Review } from './agent-review.js';
import type { DesignArtifact } from '../spec/diagrams.js';
import type { CommandRunner, GateEvaluator, GateOutcome } from './gates.js';
import { addFixupTask, composeImplementation, isTaskPhase, nextTask } from './task-runner.js';
import type { ExecuteOptions, PhaseExecutor } from './phase-executor.js';
import type { AgentRuntime } from '../agent/runtime.js';

export interface RunEngineDeps {
  registry: WorkflowRegistry;
  store: RunStore;
  executor: PhaseExecutor;
  gates: GateEvaluator;
  /** Repo root: working directory for agents and gate commands of non-code phases. */
  cwd: string;
  /** Per-run git worktree for code phases; without it they run in `cwd` (demo, tests). */
  worktrees?: Worktrees;
  /** Safety net against goto loops: max phase executions per run. */
  maxPhaseExecutions?: number;
  now?: () => Date;
  onChange?: (state: RunState) => void;
  /** Runtime of test runs (`create(..., { test: true })`); without it they cannot be created. */
  testRuntime?: AgentRuntime;
  /** Runs the workflow's hooks; without it hooks are ignored. */
  commands?: CommandRunner;
  /** The repo's project commands (`.telar/project.yaml` or detected); throws if they cannot be told. */
  project?: () => Promise<RunProject>;
}

const HOOK_TIMEOUT_MS = 2 * 60_000;

export interface CreateOptions {
  /** Run this YAML (an unsaved draft) instead of the registered workflow. */
  yaml?: string;
  /** A trial: its agents are `testRuntime`. */
  test?: boolean;
}

const CODE_PHASES: ReadonlySet<string> = new Set(['implement', 'digest']);

export type GateDecision =
  | { decision: 'approve' }
  | { decision: 'request_changes'; note: string }
  /** Task gates only: drop the task's commits and every task that depends on it. */
  | { decision: 'discard' };

/**
 * State machine per run: pending → running → awaiting_gate → passed/failed → next.
 * Persists after every transition; the workflow YAML is snapshotted into the run dir so resume is deterministic.
 */
export class RunEngine {
  constructor(private readonly deps: RunEngineDeps) {}

  async create(workflowId: string, input: Record<string, string>, options: CreateOptions = {}): Promise<RunState> {
    if (options.test && !this.deps.testRuntime) throw new Error('This Telar has no test runtime: test runs are not available.');
    const { workflow, yaml } = options.yaml
      ? { workflow: loadWorkflowOrThrow(options.yaml, `draft of ${workflowId}`), yaml: options.yaml }
      : this.deps.registry.get(workflowId);
    const project = await this.projectFor(workflow);
    const now = this.now();
    const title = renderTemplate(workflow.run_naming, { input }) || workflow.id;
    const runId = await this.uniqueRunId(`${now.toISOString().slice(0, 10)}-${slugify(title)}`);

    const phases: Record<string, PhaseState> = {};
    for (const p of workflow.phases) phases[p.id] = { status: 'pending', attempts: 0, artifact: p.output.artifact };

    const state: RunState = {
      runId,
      workflow: { id: workflow.id, version: workflow.version },
      title,
      input,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      status: 'running',
      currentPhase: workflow.phases[0]!.id,
      phases,
      usage: { tokensIn: 0, tokensOut: 0, costEur: 0, budgetEur: workflow.defaults.budget_eur },
      ...(options.test ? { test: true } : {}),
      ...(project ? { project } : {}),
    };
    await this.deps.store.saveState(state);
    await writeFile(join(this.deps.store.runDir(runId), 'workflow.yaml'), yaml, 'utf8');
    await this.event(runId, { type: 'run.created', workflow: `${workflow.id}@${workflow.version}` });
    return state;
  }

  /** Test runs never reach the real agents, even if the test runtime went missing since. */
  private runtimeOf(state: RunState): AgentRuntime | undefined {
    if (!state.test) return undefined;
    if (!this.deps.testRuntime) throw new Error('This Telar has no test runtime: a test run cannot go on.');
    return this.deps.testRuntime;
  }

  /** Runs phases until a human gate is pending, the run pauses/fails, or it is done. */
  async step(runId: string): Promise<RunState> {
    const workflow = await this.workflowOf(runId);
    let state = await this.deps.store.loadState(runId);
    if (state.status !== 'running') return state;

    const maxExec = this.deps.maxPhaseExecutions ?? 50;
    while (state.status === 'running') {
      const executed = Object.values(state.phases).reduce((n, p) => n + p.attempts, 0);
      if (executed >= maxExec) {
        state = await this.finish(state, 'failed', `stopped after ${maxExec} phase executions (loop guard)`);
        break;
      }
      if (overBudget(state)) {
        state = await this.finish(state, 'paused', `budget exceeded (${state.usage.costEur} € of ${state.usage.budgetEur} €)`);
        break;
      }
      state = await this.runPhase(state, workflow, phaseById(workflow, state.currentPhase));
    }
    return state;
  }

  /** Continue a run from disk: re-runs an interrupted phase, un-pauses a paused run. Pending gates stay pending. */
  async resume(runId: string, options: { budgetEur?: number } = {}): Promise<RunState> {
    await this.unpause(runId, options);
    return this.step(runId);
  }

  /** The persisted half of `resume`: marks a paused run as running without executing it (hosts that schedule `step`). */
  async unpause(runId: string, options: { budgetEur?: number } = {}): Promise<RunState> {
    const state = await this.deps.store.loadState(runId);
    if (options.budgetEur !== undefined) state.usage.budgetEur = options.budgetEur;
    if (state.status === 'paused') {
      state.status = 'running';
      await this.save(state);
      await this.event(runId, { type: 'run.resumed' });
    }
    return state;
  }

  async resolveGate(runId: string, decision: GateDecision, by = 'human'): Promise<RunState> {
    await this.applyGate(runId, decision, by);
    return this.step(runId);
  }

  /** The persisted half of `resolveGate`: records the decision without executing what comes next. */
  async applyGate(runId: string, decision: GateDecision, by = 'human'): Promise<RunState> {
    const workflow = await this.workflowOf(runId);
    const state = await this.deps.store.loadState(runId);
    const phase = phaseById(workflow, state.currentPhase);
    const ps = state.phases[phase.id]!;
    if (state.status !== 'awaiting_gate' || ps.status !== 'awaiting_gate') {
      throw new Error(`Run "${runId}" has no pending gate (status: ${state.status})`);
    }
    const subject = ps.pendingGate?.subject ?? '';
    delete ps.pendingGate;
    state.status = 'running';
    const at = this.now().toISOString();

    if (subject.startsWith('task:')) {
      const taskId = subject.slice('task:'.length);
      const ts = ps.tasks?.[taskId];
      if (!ts) throw new Error(`Run "${runId}" has no task ${taskId}`);
      ps.status = 'running'; // continue the task loop
      if (decision.decision === 'discard') {
        const plan = ((await this.deps.store.loadArtifact(runId, 'tasks')) as { items: Task[] }).items;
        // The task under review is always the tip of the run branch: resetting to its base drops only its work.
        if (this.deps.worktrees && state.worktree && ts.base) await this.deps.worktrees.resetTo(state.worktree, ts.base);
        ts.status = 'discarded';
        ts.files = [];
        delete ts.commit;
        const cascade = dependentsOf(Number(taskId), plan).filter((id) => {
          const s = (ps.tasks![String(id)] ??= { status: 'pending', attempts: 0 });
          if (s.status === 'done' || s.status === 'discarded') return false;
          s.status = 'discarded';
          s.discardedBecause = Number(taskId);
          return true;
        });
        await this.event(runId, { type: 'task.discarded', phase: phase.id, task: Number(taskId), cascade, by });
      } else if (decision.decision === 'approve') {
        ts.status = 'done';
        await this.event(runId, { type: 'task.accepted', phase: phase.id, task: Number(taskId), by });
      } else {
        ts.status = 'pending';
        ts.feedback = decision.note;
        await this.event(runId, { type: 'task.changes_requested', phase: phase.id, task: Number(taskId), by, note: decision.note });
      }
      await this.save(state);
      return state;
    }

    if (decision.decision === 'approve') {
      ps.gate = { result: 'pass', by, at };
      await this.event(runId, { type: 'gate.resolved', phase: phase.id, result: 'pass', by });
      await this.advance(state, workflow, phase);
    } else if (decision.decision === 'discard') {
      throw new Error('Only a task can be discarded, not a whole phase');
    } else {
      // "Request changes" re-runs the same phase with the note as feedback; it does not count as on_fail.
      ps.gate = { result: 'fail', by, at, note: decision.note };
      ps.status = 'pending';
      ps.feedback = decision.note;
      await this.event(runId, { type: 'gate.resolved', phase: phase.id, result: 'changes_requested', by, note: decision.note });
      await this.save(state);
    }
    return state;
  }

  async cancel(runId: string): Promise<RunState> {
    return this.finish(await this.deps.store.loadState(runId), 'cancelled');
  }

  // ---------------------------------------------------------------------------

  /**
   * Runs tasks.json one task at a time in dependency order (one agent session per task), committing each
   * to the run branch. Returns the composed artifact when every task is settled; undefined when it stopped
   * for a task review or paused.
   */
  private async runTasks(state: RunState, workflow: Workflow, phase: Phase, cwd: string): Promise<{ artifact: unknown } | undefined> {
    const { store, worktrees: wt } = this.deps;
    const ps = state.phases[phase.id]!;
    const plan = (await store.loadArtifact(state.runId, 'tasks') as { items: Task[] }).items;
    const review = phase.options.mode === 'review_each';
    if (!ps.tasks) {
      ps.tasks = {};
      if (Number(phase.options.parallel) > 1) {
        await this.event(state.runId, { type: 'warning', phase: phase.id, text: 'parallel > 1 not supported yet: tasks run one at a time' });
      }
    }
    const saveImplementation = async () => {
      const json = composeImplementation(plan, ps.tasks!);
      const version = await store.saveArtifact(state.runId, phase.output.artifact, json, await this.deps.executor.markdown.render(phase.name, json, phase.output.markdown));
      await this.event(state.runId, { type: 'artifact.saved', phase: phase.id, artifact: phase.output.artifact, version });
    };

    for (;;) {
      let next = nextTask(plan, ps.tasks);
      if (!next && ps.feedback) {
        // Plan finished but the phase got feedback (failed gate, change request): work it as one more task.
        next = { task: addFixupTask(ps, ps.feedback) };
        delete ps.feedback;
      }
      if (!next) break;
      if ('blocked' in next) {
        ps.status = 'failed';
        ps.lastError = `Tareas bloqueadas (ciclo o dependencia inexistente): ${next.blocked.map((t) => t.id).join(', ')}`;
        await this.finish(state, 'paused', ps.lastError);
        return undefined;
      }

      const task = next.task;
      const ts = (ps.tasks[String(task.id)] ??= { status: 'pending', attempts: 0 });
      if (wt && state.worktree && !ts.base) ts.base = await wt.head(state.worktree);
      ts.status = 'running';
      ts.attempts += 1;
      await this.save(state);
      await this.event(state.runId, { type: 'task.started', phase: phase.id, task: task.id, attempt: ts.attempts });

      const result = await this.deps.executor.execute(state.runId, workflow, phase, cwd, {
        feedback: ts.feedback,
        sessionId: ts.session,
        runInput: state.input,
        schemaId: 'task-report',
        extraInputs: { task },
        save: false,
        eventTags: { task: task.id },
        runtime: this.runtimeOf(state),
      });
      if (result.sessionId) ts.session = result.sessionId;
      state.usage.costEur = round(state.usage.costEur + result.costEur);
      await this.event(state.runId, { type: 'agent.cost', phase: phase.id, task: task.id, costEur: result.costEur });
      state.usage.tokensIn += result.tokensIn;
      state.usage.tokensOut += result.tokensOut;
      if (!result.ok) {
        ts.status = 'pending';
        ps.status = 'failed';
        ps.lastError = `Tarea ${task.id}: ${result.error}`;
        await this.finish(state, 'paused', ps.lastError);
        return undefined;
      }

      delete ts.feedback;
      ts.report = result.artifact as TaskReport;
      if (wt && state.worktree) {
        ts.commit = await wt.commit(state.worktree, `telar: task ${task.id} — ${task.title}`);
        ts.files = await wt.numstat(state.worktree, ts.base!);
      }
      const blocked = ts.report.status === 'blocked';
      ts.status = review || blocked ? 'review' : 'done';
      await saveImplementation();
      await this.event(state.runId, { type: 'task.finished', phase: phase.id, task: task.id, status: ts.report.status, commit: ts.commit });

      if (ts.status === 'review') {
        const outside = await this.filesOutsideDesign(state.runId, ts.files ?? []);
        ps.status = 'awaiting_gate';
        ps.pendingGate = {
          type: 'human',
          subject: `task:${task.id}`,
          reason: blocked ? `Bloqueada: ${ts.report.summary}` : deviationReason(ts.report.deviations.length, outside.length),
        };
        state.status = 'awaiting_gate';
        await this.save(state);
        await this.event(state.runId, { type: 'gate.waiting', phase: phase.id, subject: ps.pendingGate.subject, reason: ps.pendingGate.reason });
        return undefined;
      }
      await this.save(state);
      if (overBudget(state)) {
        await this.finish(state, 'paused', `budget exceeded (${state.usage.costEur} € of ${state.usage.budgetEur} €)`);
        return undefined;
      }
    }

    await saveImplementation();
    return { artifact: composeImplementation(plan, ps.tasks) };
  }

  /** Digest: the agent gets the branch numstat; its numbers are replaced by computed ones. */
  private async digestOptions(state: RunState): Promise<Pick<ExecuteOptions, 'extraInputs' | 'transform'>> {
    const { store, worktrees: wt } = this.deps;
    const load = async <T>(id: string) => ((await store.hasArtifact(state.runId, id)) ? ((await store.loadArtifact(state.runId, id)) as T) : undefined);
    const info = state.worktree;
    // The run's work starts after the setup commit; what setup changed is reported apart.
    const from = info?.setupCommit ?? info?.base;
    const branchFiles = wt && info && from ? await wt.numstat(info, from) : undefined;
    const setupFiles = wt && info?.setupCommit ? await wt.numstat(info, info.base, info.setupCommit) : undefined;
    const plan = (await load<{ items: Task[] }>('tasks'))?.items ?? [];
    const impl = await load<ImplementationArtifact>('implementation');
    // What tasks cover: requirements (feature) or the problems of an analysis (refactor); bugfix has neither.
    const reqs =
      (await load<{ items: Requirement[] }>('requirements'))?.items ?? (await load<{ problems: { id: string }[] }>('analysis'))?.problems;
    return {
      extraInputs:
        branchFiles && info
          ? { branch: { name: info.branch, base: from, files: branchFiles, ...(setupFiles?.length ? { setup: { commit: info.setupCommit, files: setupFiles } } : {}) } }
          : {},
      transform: (json) => {
        const d = json as DigestArtifact;
        return {
          ...d,
          ...(impl ? { stats: digestStats(plan, impl, reqs, branchFiles) } : {}),
          deviations: d.deviations.map((x) => ({ ...x, designUpdated: false })), // only the human action sets it
        };
      },
    };
  }

  /**
   * Closes a finished run: merges, keeps or deletes its branch, and always removes the worktree.
   * A failed merge (dirty checkout, conflicts) throws and leaves everything as it was.
   */
  async close(runId: string, branch: 'merge' | 'keep' | 'discard'): Promise<RunState> {
    const state = await this.deps.store.loadState(runId);
    if (state.status !== 'done') throw new Error(`Run "${runId}" is not finished (status: ${state.status})`);
    if (state.closed) throw new Error(`Run "${runId}" is already closed`);
    const wt = this.deps.worktrees;
    const closed: NonNullable<RunState['closed']> = { branch, at: this.now().toISOString() };
    if (wt && state.worktree) {
      if (branch === 'merge') {
        closed.into = await wt.currentBranch();
        closed.mergeCommit = await wt.merge(state.worktree);
      }
      await wt.remove(state.worktree, { deleteBranch: branch === 'discard' });
    }
    state.closed = closed;
    await this.save(state);
    await this.event(runId, { type: 'run.closed', ...closed });
    return state;
  }

  /** Writes the implementation's deviations into design.json as decisions (new version) and marks them in the digest. */
  async updateDesignWithDeviations(runId: string): Promise<void> {
    const { store } = this.deps;
    const workflow = await this.workflowOf(runId);
    const digest = (await store.loadArtifact(runId, 'digest')) as DigestArtifact;
    const design = (await store.loadArtifact(runId, 'design')) as DesignArtifact;
    const updated = designWithDeviations(design, digest.deviations);
    const render = (id: string, json: unknown) => {
      const phase = workflow.phases.find((p) => p.output.artifact === id);
      return this.deps.executor.markdown.render(phase?.name ?? id, json, phase?.output.markdown);
    };
    if (updated) {
      const version = await store.saveArtifact(runId, 'design', updated, await render('design', updated));
      await this.event(runId, { type: 'artifact.saved', artifact: 'design', version, by: 'human', reason: 'deviations' });
    }
    if (digest.deviations.some((d) => !d.designUpdated)) {
      const marked = { ...digest, deviations: digest.deviations.map((d) => ({ ...d, designUpdated: true })) };
      const version = await store.saveArtifact(runId, 'digest', marked, await render('digest', marked));
      await this.event(runId, { type: 'artifact.saved', artifact: 'digest', version, by: 'human', reason: 'design updated' });
    }
    this.deps.onChange?.(await store.loadState(runId));
  }

  private async filesOutsideDesign(runId: string, files: { path: string }[]): Promise<string[]> {
    if (!(await this.deps.store.hasArtifact(runId, 'design'))) return [];
    const tests = (await this.deps.store.loadState(runId)).project?.tests;
    return filesOutsideDesign(files, (await this.deps.store.loadArtifact(runId, 'design')) as DesignArtifact, tests);
  }

  /** Code phases work in the run's worktree (created on first use); the rest in the repo. */
  private async cwdFor(state: RunState, workflow: Workflow, phase: Phase): Promise<string> {
    const wt = this.deps.worktrees;
    if (!wt || !CODE_PHASES.has(phase.kind)) return this.deps.cwd;
    const created = !state.worktree;
    const info = await wt.ensure(state.runId, { existing: state.worktree, setup: workflow.worktree?.setup });
    if (created) {
      state.worktree = info;
      await this.save(state);
      await this.event(state.runId, { type: 'worktree.created', phase: phase.id, ...info });
    }
    return wt.resolve(info);
  }

  private async runPhase(state: RunState, workflow: Workflow, phase: Phase): Promise<RunState> {
    const ps = state.phases[phase.id]!;
    // A task-driven phase coming back from a task review (or a crash) continues; it is not a new attempt.
    const continuing = ps.status === 'running' && ps.tasks !== undefined;
    ps.status = 'running';
    if (!continuing) ps.attempts += 1;
    delete ps.lastError;
    await this.save(state);
    if (!continuing) await this.event(state.runId, { type: 'phase.started', phase: phase.id, attempt: ps.attempts });

    let cwd: string;
    try {
      cwd = await this.cwdFor(state, workflow, phase);
    } catch (e) {
      ps.status = 'failed';
      ps.lastError = e instanceof Error ? e.message : String(e);
      return this.finish(state, 'paused', ps.lastError);
    }

    let artifact: unknown;
    if (isTaskPhase(phase)) {
      const done = await this.runTasks(state, workflow, phase, cwd);
      if (!done) return state; // waiting for a task review, or paused
      artifact = done.artifact;
    } else {
      const result = await this.deps.executor.execute(state.runId, workflow, phase, cwd, {
        feedback: ps.feedback,
        sessionId: ps.session,
        runInput: state.input,
        ...(phase.kind === 'digest' ? await this.digestOptions(state) : {}),
        runtime: this.runtimeOf(state),
      });
      if (result.sessionId) ps.session = result.sessionId;
      state.usage.costEur = round(state.usage.costEur + result.costEur);
      await this.event(state.runId, { type: 'agent.cost', phase: phase.id, role: phase.agent.role, costEur: result.costEur });
      state.usage.tokensIn += result.tokensIn;
      state.usage.tokensOut += result.tokensOut;

      if (!result.ok) {
        // Output never validated (or the agent crashed): pause so a human can inspect and resume.
        ps.status = 'failed';
        ps.lastError = result.error;
        return this.finish(state, 'paused', result.error);
      }
      delete ps.feedback;
      artifact = result.artifact;
    }

    const outcome = phase.gate.type === 'agent-review' ? await this.review(state, workflow, phase, artifact, cwd) : await this.deps.gates.evaluate({ gate: phase.gate, artifact, cwd });
    await this.event(state.runId, { type: 'gate.evaluated', phase: phase.id, gate: phase.gate.type, ...outcome });

    if (outcome.result === 'ask') {
      ps.status = 'awaiting_gate';
      ps.pendingGate = { type: phase.gate.type, subject: `phase:${phase.id}`, reason: outcome.reason };
      state.status = 'awaiting_gate';
      await this.save(state);
      await this.event(state.runId, { type: 'gate.waiting', phase: phase.id, subject: ps.pendingGate.subject, reason: outcome.reason });
    } else if (outcome.result === 'pass') {
      ps.gate = { result: 'pass', by: outcome.by, at: this.now().toISOString(), note: outcome.reason };
      await this.advance(state, workflow, phase);
    } else {
      ps.gate = { result: 'fail', by: outcome.by, at: this.now().toISOString(), note: outcome.reason };
      await this.handleFail(state, workflow, phase, outcome.reason);
    }
    return state;
  }

  /**
   * agent-review gate: a `reviewer` with another model, read-only tools and a fresh session reads the phase's work
   * against the rubric. Its review is saved as `<phase>.review`; any failure of the reviewer goes to a human.
   */
  private async review(state: RunState, workflow: Workflow, phase: Phase, artifact: unknown, cwd: string): Promise<GateOutcome> {
    const gate = phase.gate;
    const threshold = gate.threshold ?? DEFAULT_THRESHOLD;
    try {
      const rubric = await this.deps.executor.loadRubric(gate.rubric!);
      const extraInputs: Record<string, unknown> = { [phase.output.artifact]: artifact, review: { phase: phase.id, artifact: phase.output.artifact, rubric } };
      const wt = this.deps.worktrees;
      if (wt && state.worktree && CODE_PHASES.has(phase.kind)) {
        const base = state.worktree.setupCommit ?? state.worktree.base;
        extraInputs.diff = { base, committed: await wt.diff(state.worktree, base, 'HEAD'), note: `Run \`git diff ${base}\` to also see what is not committed yet.` };
      }
      const result = await this.deps.executor.execute(state.runId, workflow, reviewerPhase(phase), cwd, { runInput: state.input, extraInputs, runtime: this.runtimeOf(state) });
      state.usage.costEur = round(state.usage.costEur + result.costEur);
      state.usage.tokensIn += result.tokensIn;
      state.usage.tokensOut += result.tokensOut;
      await this.event(state.runId, { type: 'agent.cost', phase: phase.id, role: 'reviewer', costEur: result.costEur });
      return result.ok ? decideReview(result.artifact as Review, threshold) : decideReview(undefined, threshold, result.error);
    } catch (e) {
      return decideReview(undefined, threshold, (e as Error).message);
    }
  }

  private async advance(state: RunState, workflow: Workflow, phase: Phase): Promise<void> {
    state.phases[phase.id]!.status = 'passed';
    delete state.phases[phase.id]!.reentry;
    // Task phases commit per task; any other code phase is checkpointed here, so a later task reset
    // (discard) can never drop its work. With nothing to commit, `commit` just returns HEAD.
    const wt = this.deps.worktrees;
    if (wt && state.worktree && phase.kind === 'implement' && !isTaskPhase(phase)) {
      const commit = await wt.commit(state.worktree, `telar: ${phase.name}`);
      await this.event(state.runId, { type: 'phase.committed', phase: phase.id, commit });
    }
    const index = workflow.phases.indexOf(phase);
    const next = phase.next ?? workflow.phases[index + 1]?.id;
    await this.event(state.runId, { type: 'phase.passed', phase: phase.id, next: next ?? null });
    if (!next) {
      await this.finish(state, 'done');
      return;
    }
    state.currentPhase = next;
    await this.save(state);
  }

  private async handleFail(state: RunState, workflow: Workflow, phase: Phase, reason?: string): Promise<void> {
    const ps = state.phases[phase.id]!;
    ps.failures = (ps.failures ?? 0) + 1;
    const retry = phase.on_fail?.retry ?? 0;
    ps.feedback = reason ? `The "${phase.gate.type}" gate failed:\n${reason}` : undefined;

    if (ps.failures <= retry) {
      ps.status = 'pending';
      await this.event(state.runId, { type: 'phase.retry', phase: phase.id, failures: ps.failures, retry });
      await this.save(state);
      return;
    }

    const goto = phase.on_fail?.goto;
    if (!goto) {
      ps.status = 'failed';
      await this.finish(state, 'failed', reason);
      return;
    }

    const failures = ps.failures;
    const gotoFeedback = `Phase "${phase.id}" failed ${failures} time(s); last reason:\n${reason ?? '(none)'}`;
    // Re-enter `goto`: reset it and every phase after it up to (and including) the failing one.
    const from = workflow.phases.findIndex((p) => p.id === goto);
    const to = workflow.phases.indexOf(phase);
    for (const p of workflow.phases.slice(Math.min(from, to), Math.max(from, to) + 1)) {
      const s = state.phases[p.id]!;
      s.status = 'pending';
      s.failures = 0;
      delete s.pendingGate;
      delete s.session; // re-entered phases start a fresh session: no discarded reasoning carried over
      delete s.tasks; // and a fresh task plan
    }
    state.phases[goto]!.feedback = gotoFeedback;
    state.phases[goto]!.reentry = { from: phase.id, failures, reason, at: this.now().toISOString() };
    state.currentPhase = goto;
    await this.event(state.runId, { type: 'phase.goto', phase: phase.id, goto });
    await this.save(state);
  }

  private async finish(state: RunState, status: RunState['status'], reason?: string): Promise<RunState> {
    state.status = status;
    await this.save(state);
    await this.event(state.runId, { type: `run.${status}`, reason });
    return state;
  }

  private async save(state: RunState): Promise<void> {
    state.updatedAt = this.now().toISOString();
    await this.deps.store.saveState(state);
    this.deps.onChange?.(structuredClone(state));
  }

  private async event(runId: string, e: { type: string } & Record<string, unknown>) {
    await this.deps.store.appendEvent(runId, e);
    if ((HOOK_EVENTS as readonly string[]).includes(e.type)) await this.hook(runId, e.type as HookEvent, e.phase as string | undefined);
  }

  /** Runs the workflow's hook for `event`, if any. A failing hook is recorded; it never stops the run. */
  private async hook(runId: string, event: HookEvent, phase?: string): Promise<void> {
    const { commands, store } = this.deps;
    if (!commands) return;
    const command = (await this.workflowOf(runId)).hooks?.[event];
    if (!command) return;
    const state = await store.loadState(runId);
    if (state.test) return; // trying a draft must never release, deploy or notify for real
    const cwd = state.worktree && this.deps.worktrees ? this.deps.worktrees.resolve(state.worktree) : this.deps.cwd;
    const env = {
      TELAR_EVENT: event,
      TELAR_RUN_ID: runId,
      TELAR_WORKFLOW: state.workflow.id,
      TELAR_PHASE: phase ?? state.currentPhase,
      TELAR_BRANCH: state.worktree?.branch ?? '',
    };
    const { exitCode, output } = await commands.run(command, cwd, { env, timeoutMs: HOOK_TIMEOUT_MS });
    if (exitCode !== 0) await store.appendEvent(runId, { type: 'hook.failed', hook: event, command, exitCode, output: output.slice(-2000) });
  }

  /** The workflow snapshot the run was created with (not the registry's current version). */
  getWorkflow(runId: string): Promise<Workflow> {
    return this.workflowOf(runId);
  }

  private async workflowOf(runId: string): Promise<Workflow> {
    const file = join(this.deps.store.runDir(runId), 'workflow.yaml');
    const workflow = loadWorkflowOrThrow(await readFile(file, 'utf8'), file);
    return resolveCommands(workflow, (await this.deps.store.loadState(runId)).project);
  }

  /**
   * The project commands a new run keeps. A workflow that names them cannot start without them;
   * one with literal commands starts anyway (its project only tells which files are tests).
   */
  private async projectFor(workflow: Workflow): Promise<RunProject | undefined> {
    if (!usesProjectCommands(workflow)) return this.deps.project?.().catch(() => undefined);
    if (!this.deps.project) throw new ProjectConfigError(`El workflow «${workflow.id}» usa comandos del proyecto y este Telar no los conoce.`);
    const project = await this.deps.project();
    resolveCommands(workflow, project);
    return project;
  }

  private async uniqueRunId(base: string): Promise<string> {
    let id = base;
    for (let n = 2; await this.deps.store.exists(id); n++) id = `${base}-${n}`;
    return id;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }
}

function phaseById(workflow: Workflow, id: string): Phase {
  const phase = workflow.phases.find((p) => p.id === id);
  if (!phase) throw new Error(`Phase "${id}" not found in workflow "${workflow.id}"`);
  return phase;
}

/** Transitive dependents of a task in the plan. */
function dependentsOf(id: number, plan: Task[]): number[] {
  const out = new Set<number>();
  const visit = (of: number) => {
    for (const t of plan) if (t.dependsOn.includes(of) && !out.has(t.id)) (out.add(t.id), visit(t.id));
  };
  visit(id);
  return [...out];
}

function deviationReason(declared: number, outside: number): string | undefined {
  const parts = [declared && `${declared} desvío(s) declarado(s)`, outside && `${outside} fichero(s) fuera del diseño`].filter(Boolean);
  return parts.length ? parts.join(' · ') : undefined;
}

const overBudget = (s: RunState) => s.usage.budgetEur !== undefined && s.usage.costEur > s.usage.budgetEur;
const round = (n: number) => Math.round(n * 10000) / 10000;

export function slugify(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'run';
}

/** `{{input.slug}}`-style templates; unknown keys render empty. */
export function renderTemplate(tpl: string, scope: Record<string, unknown>): string {
  return tpl.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, path: string) => {
    const v = path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), scope);
    return v === undefined || v === null ? '' : String(v);
  });
}
