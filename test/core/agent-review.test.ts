import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SAMPLE_ARTIFACTS } from '../../src/core/agent/fixtures.js';
import { toolPolicy } from '../../src/core/agent/tool-policy.js';
import { REVIEWER_TOOLS } from '../../src/core/engine/agent-review.js';
import { createTelar, FakeRuntime, loadWorkflow } from '../../src/core/index.js';

const BUNDLED = fileURLToPath(new URL('../../workflows', import.meta.url));
const PROMPTS = fileURLToPath(new URL('../../prompts', import.meta.url));

let repo: string;
beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'telar-review-'));
  await writeFile(join(repo, 'package.json'), '{}');
});
afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});

const review = (patch: Record<string, unknown>) => ({ ...SAMPLE_ARTIFACTS.review, ...patch });
const FAIL = review({ verdict: 'fail', score: 0.3, summary: 'Falta cubrir P2', findings: [{ severity: 'high', description: 'Ninguna tarea cubre P2', ref: 'P2' }] });

/** A refactor run up to its `tasks` gate (analysis and proposal approved by hand). */
async function toTasksGate(runtime: FakeRuntime) {
  const core = await createTelar({
    repoRoot: repo,
    bundledWorkflowsDir: BUNDLED,
    bundledPromptsDir: PROMPTS,
    runtime,
    commands: { run: async () => ({ exitCode: 0, output: '' }) },
    worktrees: null,
  });
  const run = await core.engine.create('refactor', { slug: 'csv' });
  let s = await core.engine.step(run.runId);
  for (const phase of ['analysis', 'proposal']) {
    expect(s.currentPhase).toBe(phase);
    s = await core.engine.resolveGate(run.runId, { decision: 'approve' });
  }
  return { ...core, s, runId: run.runId };
}

describe('agent-review gate', () => {
  it('pass with score ≥ threshold passes; the reviewer is read-only, another model, a fresh session, and is paid for', async () => {
    const runtime = new FakeRuntime();
    const { s, store, runId } = await toTasksGate(runtime);
    expect(s.phases.tasks).toMatchObject({ status: 'passed', gate: { result: 'pass', by: 'agent-review' } });

    const reviewer = runtime.calls.find((c) => c.role === 'reviewer')!;
    const planner = runtime.calls.find((c) => c.phaseId === 'tasks')!;
    expect(reviewer).toMatchObject({ phaseId: 'tasks.review', model: 'claude-opus-5-5', tools: REVIEWER_TOOLS, resumeSession: undefined });
    expect(reviewer.model).not.toBe(planner.model);
    expect(reviewer.inputs).toMatchObject({ tasks: expect.anything(), analysis: expect.anything(), design: expect.anything(), review: { rubric: expect.stringContaining('Rúbrica') } });

    expect(await store.loadArtifact(runId, 'tasks.review')).toMatchObject({ verdict: 'pass' });
    const costs = (await store.readEvents(runId)).filter((e) => e.type === 'agent.cost');
    expect(costs.filter((e) => e.phase === 'tasks').map((e) => [e.role, e.costEur])).toEqual([['refactor-planner', 0.1], ['reviewer', 0.1]]);
    const total = costs.reduce((n, e) => n + (e.costEur as number), 0);
    expect((await store.loadState(runId)).usage.costEur).toBeCloseTo(total);
  });

  it('fail sends the findings to the next attempt of the phase as feedback, and counts as a gate failure', async () => {
    const runtime = new FakeRuntime().script('tasks.review', FAIL, review({}));
    const { s, store, runId } = await toTasksGate(runtime);
    expect(s.phases.tasks).toMatchObject({ status: 'passed', failures: 1 });

    const attempts = runtime.calls.filter((c) => c.phaseId === 'tasks');
    expect(attempts).toHaveLength(2);
    expect(attempts[1]!.feedback).toMatch(/agent-review[\s\S]*\[high\] Ninguna tarea cubre P2 \(P2\)/);
    expect(await store.artifactVersions(runId, 'tasks.review')).toEqual([1]); // the failed review is kept
  });

  it('unsure goes to a human, with the review attached', async () => {
    const { s, store, runId } = await toTasksGate(new FakeRuntime().script('tasks.review', review({ verdict: 'unsure', summary: 'No sé si P3 aplica' })));
    expect(s.status).toBe('awaiting_gate');
    expect(s.phases.tasks!.pendingGate).toMatchObject({ type: 'agent-review', reason: expect.stringMatching(/no está seguro: No sé si P3 aplica/) });
    expect(await store.hasArtifact(runId, 'tasks.review')).toBe(true);
  });

  it('a pass scored below the threshold goes to a human', async () => {
    const { s } = await toTasksGate(new FakeRuntime().script('tasks.review', review({ verdict: 'pass', score: 0.6 })));
    expect(s.phases.tasks!.pendingGate?.reason).toMatch(/aprueba con score 0\.60, por debajo del umbral 0\.8/);
  });

  it('a reviewer that crashes or never gives a valid review goes to a human, never a silent pass', async () => {
    const crash = await toTasksGate(
      new FakeRuntime().script('tasks.review', () => {
        throw new Error('boom');
      }),
    );
    expect(crash.s.phases.tasks!.pendingGate?.reason).toMatch(/no dio una revisión válida: agent error: boom/);

    await rm(repo, { recursive: true, force: true });
    repo = await mkdtemp(join(tmpdir(), 'telar-review-'));
    await writeFile(join(repo, 'package.json'), '{}');
    const invalid = await toTasksGate(new FakeRuntime().script('tasks.review', { nope: 1 }, { nope: 1 }, { nope: 1 }));
    expect(invalid.s.phases.tasks!.status).toBe('awaiting_gate');
    expect(invalid.s.phases.tasks!.pendingGate?.reason).toMatch(/no dio una revisión válida/);
  });

  it('the reviewer gets no write tool and only read-only git commands', () => {
    const policy = toolPolicy(REVIEWER_TOOLS);
    expect(policy.tools).not.toContain('Write');
    expect(policy.tools).not.toContain('Edit');
    expect(policy.allowedTools.filter((t) => t.startsWith('Bash('))).toEqual(['Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git status:*)']);
  });
});

describe('agent-review gate · validation', () => {
  const yaml = (gate: string) =>
    readFile(join(BUNDLED, 'refactor.yaml'), 'utf8').then((t) => t.replace('gate: { type: agent-review, rubric: refactor-tasks, model: claude-opus, threshold: 0.8 }', gate));

  it('the reviewer model must differ from the phase model, unless allowed', async () => {
    const same = loadWorkflow(await yaml('gate: { type: agent-review, rubric: refactor-tasks, model: claude-sonnet-5-5 }'));
    expect(same.ok ? [] : same.errors).toEqual([expect.objectContaining({ path: 'phases[3].gate.model', message: expect.stringMatching(/same model/) })]);
    expect(loadWorkflow(await yaml('gate: { type: agent-review, rubric: refactor-tasks, model: claude-sonnet, allow_same_model: true }')).ok).toBe(true);
  });

  it('rubric and model are required', async () => {
    const r = loadWorkflow(await yaml('gate: { type: agent-review }'));
    expect(r.ok ? [] : r.errors.map((e) => e.path)).toEqual(['phases[3].gate.rubric', 'phases[3].gate.model']);
  });
});
