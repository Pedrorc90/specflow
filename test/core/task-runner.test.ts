import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SAMPLE_ARTIFACTS } from '../../src/core/agent/fixtures.js';
import type { CommandRunner } from '../../src/core/engine/gates.js';
import { nextTask } from '../../src/core/engine/task-runner.js';
import type { WorktreeInfo, Worktrees } from '../../src/core/git/worktree.js';
import { createTelar, FakeRuntime } from '../../src/core/index.js';
import type { Task } from '../../src/core/spec/coverage.js';
import type { TaskState } from '../../src/core/store/types.js';

const BUNDLED = fileURLToPath(new URL('../../workflows', import.meta.url));
const task = (id: number, dependsOn: number[] = []): Task => ({ id, title: `T${id}`, requirements: [], components: [], dependsOn, acceptance: ['ok'] });
const st = (status: TaskState['status']): TaskState => ({ status, attempts: 1 });

describe('nextTask', () => {
  const plan = [task(3, [1, 2]), task(1), task(2, [1])];

  it('follows dependency order', () => {
    expect(nextTask(plan, {})).toEqual({ task: plan[1] });
    expect(nextTask(plan, { 1: st('done') })).toEqual({ task: plan[2] });
    expect(nextTask(plan, { 1: st('done'), 2: st('discarded') })).toEqual({ task: plan[0] });
    expect(nextTask(plan, { 1: st('done'), 2: st('done'), 3: st('done') })).toBeUndefined();
  });

  it('resumes an interrupted task first and waits while one is in review', () => {
    expect(nextTask(plan, { 1: st('done'), 2: st('running') })).toEqual({ task: plan[2] });
    expect(nextTask(plan, { 1: st('review') })).toBeUndefined();
  });

  it('reports tasks that can never start', () => {
    expect(nextTask([task(1, [2]), task(2, [1])], {})).toEqual({ blocked: [task(1, [2]), task(2, [1])] });
  });
});

class Commands implements CommandRunner {
  constructor(private readonly codes: number[] = [0]) {}
  async run() {
    return { exitCode: this.codes.length > 1 ? this.codes.shift()! : this.codes[0]!, output: 'FAIL auth.test.ts' };
  }
}

class Worktree implements Worktrees {
  commits: string[] = [];
  async ensure(runId: string, o: { existing?: WorktreeInfo } = {}) {
    return o.existing ?? { path: `wt/${runId}`, branch: `telar/${runId}`, base: 'base' };
  }
  resolve(info: WorktreeInfo) {
    return join(repo, info.path);
  }
  async head() {
    return `c${this.commits.length}`;
  }
  async commit(_: WorktreeInfo, message: string) {
    this.commits.push(message);
    return this.head();
  }
  async currentBranch() {
    return 'main';
  }
  merged: string[] = [];
  removed: { branch: string; deleteBranch: boolean }[] = [];
  async merge(info: WorktreeInfo) {
    this.merged.push(info.branch);
    return 'merge-sha';
  }
  async remove(info: WorktreeInfo, opts: { deleteBranch: boolean }) {
    this.removed.push({ branch: info.branch, ...opts });
  }
  resets: string[] = [];
  async diff() {
    return '';
  }
  async resetTo(_info: WorktreeInfo, commit: string) {
    this.resets.push(commit);
  }
  async numstat(_: WorktreeInfo, from: string) {
    return [{ path: `since-${from}.ts`, added: 5, removed: 0 }];
  }
}

let repo: string;
beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'telar-tasks-'));
  await writeFile(join(repo, 'package.json'), '{}'); // an npm project: the bundled workflows name its commands
});
afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});

/** The bundled feature workflow, optionally with the implement mode switched (project workflows override bundled ones). */
async function setup(opts: { mode?: string; codes?: number[] } = {}) {
  if (opts.mode) {
    const yaml = (await readFile(join(BUNDLED, 'feature.yaml'), 'utf8')).replace('mode: review_each', `mode: ${opts.mode}`);
    await mkdir(join(repo, '.telar', 'workflows'), { recursive: true });
    await writeFile(join(repo, '.telar', 'workflows', 'feature.yaml'), yaml);
  }
  const runtime = new FakeRuntime();
  const worktrees = new Worktree();
  const core = await createTelar({ repoRoot: repo, bundledWorkflowsDir: BUNDLED, runtime, commands: new Commands(opts.codes), worktrees });
  return { ...core, runtime, worktrees };
}

/** Approves every phase gate up to implement. */
async function toImplement(engine: Awaited<ReturnType<typeof setup>>['engine']) {
  const run = await engine.create('feature', { slug: 'tasks' });
  let s = await engine.step(run.runId);
  while (s.status === 'awaiting_gate' && s.currentPhase !== 'implement') s = await engine.resolveGate(run.runId, { decision: 'approve' });
  return s;
}

const implementCalls = (runtime: FakeRuntime) => runtime.calls.filter((c) => c.phaseId === 'implement');

describe('RunEngine · digest and close', () => {
  it('computes the digest numbers from artifacts and git, not the agent', async () => {
    const { engine, store, runtime } = await setup({ mode: 'autonomous' });
    runtime.script('digest', { ...SAMPLE_ARTIFACTS.digest, deviations: [{ description: 'Redis', reason: 'escala', designUpdated: true }] });
    const s = await toImplement(engine);
    expect(s.status).toBe('done');

    const digestCall = runtime.calls.find((c) => c.phaseId === 'digest')!;
    expect(digestCall.inputs.branch).toEqual({ name: `telar/${s.runId}`, base: 'base', files: [{ path: 'since-base.ts', added: 5, removed: 0 }] });
    const digest = (await store.loadArtifact(s.runId, 'digest')) as { stats: unknown; deviations: { designUpdated: boolean }[] };
    expect(digest.stats).toEqual({ tasks: '2/2', requirements: '2/2', added: 5, removed: 0, files: 1, tests: 3 }); // last task's suite count
    expect(digest.deviations[0]!.designUpdated).toBe(false);
  });

  it('writes deviations into the design as a new version and marks them in the digest', async () => {
    const { engine, store, runtime } = await setup({ mode: 'autonomous' });
    runtime.script('digest', { ...SAMPLE_ARTIFACTS.digest, deviations: [{ description: 'Redis', reason: 'escala', designUpdated: false }] });
    const s = await toImplement(engine);
    const before = await store.artifactVersions(s.runId, 'design');

    await engine.updateDesignWithDeviations(s.runId);
    await engine.updateDesignWithDeviations(s.runId); // idempotent
    const design = (await store.loadArtifact(s.runId, 'design')) as { decisions: { title: string }[] };
    expect(design.decisions.filter((d) => d.title === 'Desvío en implementación: Redis')).toHaveLength(1);
    expect(await store.artifactVersions(s.runId, 'design')).toHaveLength(before.length + 1);
    const digest = (await store.loadArtifact(s.runId, 'digest')) as { deviations: { designUpdated: boolean }[] };
    expect(digest.deviations[0]!.designUpdated).toBe(true);
  });

  it('closes a finished run: merge keeps the branch, discard deletes it; the worktree always goes', async () => {
    const merged = await setup({ mode: 'autonomous' });
    const a = await toImplement(merged.engine);
    const closed = await merged.engine.close(a.runId, 'merge');
    expect(closed.closed).toMatchObject({ branch: 'merge', into: 'main', mergeCommit: 'merge-sha' });
    expect(merged.worktrees.removed).toEqual([{ branch: `telar/${a.runId}`, deleteBranch: false }]);
    await expect(merged.engine.close(a.runId, 'keep')).rejects.toThrow(/already closed/);

    const b = await merged.engine.create('feature', { slug: 'other' });
    await expect(merged.engine.close(b.runId, 'keep')).rejects.toThrow(/not finished/);

    const discarded = await setup({ mode: 'autonomous' });
    const c = await toImplement(discarded.engine);
    await discarded.engine.close(c.runId, 'discard');
    expect(discarded.worktrees.removed).toEqual([{ branch: `telar/${c.runId}`, deleteBranch: true }]);
    expect(discarded.worktrees.merged).toEqual([]);
  });
});

describe('RunEngine · implement task by task', () => {
  it('autonomous: runs every task in order, commits each and composes the implementation', async () => {
    const { engine, store, runtime, worktrees } = await setup({ mode: 'autonomous' });
    const s = await toImplement(engine);

    expect(s.status).toBe('done');
    const calls = implementCalls(runtime);
    expect(calls.map((c) => (c.inputs.task as Task).id)).toEqual([1, 2]);
    expect(calls[0]!.outputSchema.$id).toBe('task-report');
    expect(calls[0]!.inputs).toHaveProperty('design');
    expect(worktrees.commits).toEqual(['telar: task 1 — Create AuthService', 'telar: task 2 — Add auth middleware']);

    const impl = (await store.loadArtifact(s.runId, 'implementation')) as { tasks: { id: number; status: string; files: { path: string }[] }[] };
    expect(impl.tasks.map((t) => [t.id, t.status, t.files[0]!.path])).toEqual([
      [1, 'done', 'since-c0.ts'],
      [2, 'done', 'since-c1.ts'],
    ]);
  });

  it('review_each: a change request reruns the same task in its own session', async () => {
    const { engine, runtime, worktrees } = await setup();
    let s = await toImplement(engine);
    expect(s.phases.implement!.pendingGate).toMatchObject({ subject: 'task:1' });

    s = await engine.resolveGate(s.runId, { decision: 'request_changes', note: 'usa cookies httpOnly' });
    expect(s.phases.implement!.pendingGate).toMatchObject({ subject: 'task:1' });
    const second = implementCalls(runtime)[1]!;
    expect(second.feedback).toBe('usa cookies httpOnly');
    expect(second.resumeSession).toBeDefined();
    expect(second.resumeSession).toBe(s.phases.implement!.tasks!['1']!.session);
    expect(s.phases.implement!.tasks!['1']).toMatchObject({ status: 'review', attempts: 2, base: 'c0' });
    expect(worktrees.commits).toHaveLength(2);

    s = await engine.resolveGate(s.runId, { decision: 'approve' });
    expect(s.phases.implement!.pendingGate).toMatchObject({ subject: 'task:2' });
    expect(s.phases.implement!.attempts).toBe(1);
  });

  it('review_each: flags files outside the design in the gate reason', async () => {
    const { engine } = await setup();
    const s = await toImplement(engine);
    expect(s.phases.implement!.pendingGate!.reason).toBe('1 fichero(s) fuera del diseño'); // since-c0.ts
  });

  it('discarding a task resets the branch to its base and discards its dependents', async () => {
    const { engine, runtime, worktrees, store } = await setup();
    let s = await toImplement(engine);
    s = await engine.resolveGate(s.runId, { decision: 'discard' });

    expect(worktrees.resets).toEqual(['c0']);
    expect(s.phases.implement!.tasks).toMatchObject({ 1: { status: 'discarded' }, 2: { status: 'discarded', discardedBecause: 1 } });
    expect(implementCalls(runtime)).toHaveLength(1); // task 2 never ran
    expect(s.status).toBe('done'); // nothing left: phase gate (npm test) then digest
    const impl = (await store.loadArtifact(s.runId, 'implementation')) as { tasks: { id: number; status: string; files: unknown[] }[] };
    expect(impl.tasks.map((t) => [t.id, t.status, t.files.length])).toEqual([
      [1, 'discarded', 0],
      [2, 'discarded', 0],
    ]);
    expect((await store.readEvents(s.runId)).find((e) => e.type === 'task.discarded')).toMatchObject({ task: 1, cascade: [2] });
  });

  it('refuses to discard a whole phase', async () => {
    const { engine } = await setup();
    const run = await engine.create('feature', { slug: 'x' });
    const s = await engine.step(run.runId); // waits at requirements
    await expect(engine.resolveGate(s.runId, { decision: 'discard' })).rejects.toThrow(/Only a task/);
  });

  it('stops for a human when the agent reports the task as blocked', async () => {
    const { engine, runtime } = await setup({ mode: 'autonomous' });
    runtime.script('implement', { ...SAMPLE_ARTIFACTS['task-report'], status: 'blocked', summary: 'falta la clave de Google' });
    const s = await toImplement(engine);
    expect(s.status).toBe('awaiting_gate');
    expect(s.phases.implement!.pendingGate).toMatchObject({ subject: 'task:1', reason: 'Bloqueada: falta la clave de Google' });
  });

  it('turns a failed phase gate into a fix-up task with the failure as feedback', async () => {
    const { engine, store, runtime } = await setup({ mode: 'autonomous', codes: [1, 0] });
    const s = await toImplement(engine);

    expect(s.status).toBe('done');
    const fix = implementCalls(runtime)[2]!;
    expect(fix.inputs.task).toMatchObject({ id: 1001 });
    expect(fix.feedback).toContain('FAIL auth.test.ts');
    const impl = (await store.loadArtifact(s.runId, 'implementation')) as { tasks: { id: number }[] };
    expect(impl.tasks.map((t) => t.id)).toEqual([1, 2, 1001]);
  });

  it('pauses on an agent crash and resumes at the same task', async () => {
    const { engine, runtime } = await setup({ mode: 'autonomous' });
    runtime.script('implement', SAMPLE_ARTIFACTS['task-report'], () => {
      throw new Error('boom');
    });
    let s = await toImplement(engine);
    expect(s.status).toBe('paused');
    expect(s.phases.implement!.lastError).toMatch(/^Tarea 2: agent error: boom/);

    s = await engine.resume(s.runId);
    expect(s.status).toBe('done');
    expect(implementCalls(runtime).map((c) => (c.inputs.task as Task).id)).toEqual([1, 2, 2]);
  });
});
