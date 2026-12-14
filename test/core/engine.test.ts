import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SAMPLE_ARTIFACTS } from '../../src/core/agent/fixtures.js';
import { createTelar, FakeRuntime } from '../../src/core/index.js';
import type { CommandRunner } from '../../src/core/engine/gates.js';
import type { WorktreeInfo, Worktrees } from '../../src/core/git/worktree.js';

const BUNDLED = fileURLToPath(new URL('../../workflows', import.meta.url));

/** Returns scripted exit codes per command (consumed in order; the last one repeats). */
class FakeCommands implements CommandRunner {
  readonly calls: string[] = [];
  readonly cwds: string[] = [];
  readonly envs: (Record<string, string> | undefined)[] = [];
  constructor(private readonly codes: Record<string, number[]> = {}) {}
  async run(command: string, cwd: string, options?: { env?: Record<string, string> }) {
    this.calls.push(command);
    this.cwds.push(cwd);
    this.envs.push(options?.env);
    const queue = this.codes[command] ?? [0];
    const exitCode = queue.length > 1 ? queue.shift()! : queue[0]!;
    return { exitCode, output: `ran ${command}` };
  }
}

let repo: string;
beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'telar-test-'));
  await writeFile(join(repo, 'package.json'), '{}'); // an npm project: the bundled workflows name its commands
});
afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});

/** Hands out `<repo>/wt/<runId>` without git; counts ensure calls. */
class FakeWorktrees implements Worktrees {
  ensures = 0;
  async ensure(runId: string, opts: { existing?: WorktreeInfo; setup?: string } = {}) {
    this.ensures++;
    return opts.existing ?? { path: `wt/${runId}`, branch: `telar/${runId}`, base: 'abc123' };
  }
  resolve(info: WorktreeInfo) {
    return join(repo, info.path);
  }
  commits: string[] = [];
  async head() {
    return `sha${this.commits.length}`;
  }
  async commit(_info: WorktreeInfo, message: string) {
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
  async numstat() {
    return [{ path: 'src/x.ts', added: 10, removed: 1 }];
  }
}

const setup = (runtime = new FakeRuntime(), commands = new FakeCommands(), worktrees: Worktrees = new FakeWorktrees()) =>
  createTelar({ repoRoot: repo, bundledWorkflowsDir: BUNDLED, runtime, commands, worktrees }).then((core) => ({ ...core, runtime, commands, worktrees }));

const withField = (schema: string, patch: Record<string, unknown>) => ({ ...SAMPLE_ARTIFACTS[schema], ...patch });

describe('RunEngine · feature', () => {
  it('runs end to end, skipping capture via auto_if and pausing on human gates', async () => {
    const { engine, store, commands } = await setup();
    const run = await engine.create('feature', { slug: 'Login OAuth' });
    expect(run.runId).toMatch(/^\d{4}-\d{2}-\d{2}-login-oauth$/);

    let s = await engine.step(run.runId);
    expect(s.phases.capture!.gate).toMatchObject({ result: 'pass', by: 'auto_if' });
    expect(s).toMatchObject({ status: 'awaiting_gate', currentPhase: 'requirements' });
    expect(s.phases.requirements!.pendingGate).toMatchObject({ type: 'human' });

    for (const phase of ['requirements', 'design', 'tasks']) {
      expect(s.currentPhase).toBe(phase);
      s = await engine.resolveGate(run.runId, { decision: 'approve' });
    }
    // implement runs task by task (mode: review_each): one review per task.
    for (const task of [1, 2]) {
      expect(s.phases.implement!.pendingGate).toMatchObject({ type: 'human', subject: `task:${task}` });
      s = await engine.resolveGate(run.runId, { decision: 'approve' });
    }

    expect(s.status).toBe('done');
    expect(commands.calls).toEqual(['npm test']);
    expect(Object.values(s.phases).every((p) => p.status === 'passed')).toBe(true);
    expect(s.phases.implement!.attempts).toBe(1);
    expect(s.usage.costEur).toBeCloseTo(0.7); // 5 phases + 2 tasks

    const files = await readdir(join(store.runDir(run.runId), 'artifacts'));
    for (const a of ['capture', 'requirements', 'design', 'tasks', 'implementation', 'digest']) {
      expect(files).toContain(`${a}.json`);
      expect(files).toContain(`${a}.md`);
    }
    const types = (await store.readEvents(run.runId)).map((e) => e.type);
    expect(types[0]).toBe('run.created');
    expect(types.at(-1)).toBe('run.done');
  });

  it('asks a human when auto_if is not met', async () => {
    const { engine, runtime } = await setup();
    runtime.script('capture', withField('capture', { gaps: ['who are the users?'] }));
    const run = await engine.create('feature', { slug: 'x' });
    const s = await engine.step(run.runId);
    expect(s).toMatchObject({ status: 'awaiting_gate', currentPhase: 'capture' });
  });

  it('resumes from disk with a fresh engine instance', async () => {
    const a = await setup();
    const run = await a.engine.create('feature', { slug: 'resume' });
    await a.engine.step(run.runId);

    const b = await setup(); // new objects, same repo
    const s = await b.engine.resolveGate(run.runId, { decision: 'approve' });
    expect(s).toMatchObject({ status: 'awaiting_gate', currentPhase: 'design' });
    expect(b.runtime.calls.map((c) => c.phaseId)).toEqual(['design']);
    expect(Object.keys(b.runtime.calls[0]!.inputs)).toEqual(['requirements', 'input']);
  });

  it('re-runs a phase interrupted mid-execution', async () => {
    const { engine, store, runtime } = await setup();
    const run = await engine.create('feature', { slug: 'crash' });
    const state = await store.loadState(run.runId);
    state.phases.capture!.status = 'running'; // simulate a crash after marking running
    await store.saveState(state);

    const s = await engine.resume(run.runId);
    expect(s.currentPhase).toBe('requirements');
    expect(runtime.calls.map((c) => c.phaseId)).toEqual(['capture', 'requirements']);
  });

  it('re-runs the phase with feedback when a human requests changes, keeping v1', async () => {
    const { engine, store, runtime } = await setup();
    const run = await engine.create('feature', { slug: 'changes' });
    await engine.step(run.runId);

    const s = await engine.resolveGate(run.runId, { decision: 'request_changes', note: 'Add R3 for logout' });
    expect(s).toMatchObject({ status: 'awaiting_gate', currentPhase: 'requirements' });
    expect(s.phases.requirements!.attempts).toBe(2);
    expect(runtime.calls.at(-1)!.feedback).toBe('Add R3 for logout');
    // Same phase: the agent resumes its own session and gets the run input.
    expect(runtime.calls.at(-1)!.resumeSession).toBe(s.phases.requirements!.session);
    expect(runtime.calls.at(-1)!.resumeSession).toMatch(/^fake-requirements-/);
    expect(runtime.calls[0]!.inputs.input).toEqual({ slug: 'changes' });
    expect(await store.artifactVersions(run.runId, 'requirements')).toEqual([1]);
  });

  it('retries invalid output with validation feedback, then pauses when retries are exhausted', async () => {
    const { engine, runtime } = await setup();
    const bad = withField('capture', { clarity: 'high' });
    runtime.script('capture', bad); // 1 invalid, then valid sample
    const run = await engine.create('feature', { slug: 'invalid' });
    let s = await engine.step(run.runId);
    expect(s.currentPhase).toBe('requirements');
    expect(runtime.calls[1]!.feedback).toContain('/clarity: must be number');

    runtime.script('requirements', bad, bad, bad); // max_retries 2 → 3 attempts
    s = await engine.resolveGate(run.runId, { decision: 'request_changes', note: 'again' });
    expect(s.status).toBe('paused');
    expect(s.phases.requirements).toMatchObject({ status: 'failed' });

    s = await engine.resume(run.runId); // runtime now returns valid samples
    expect(s).toMatchObject({ status: 'awaiting_gate', currentPhase: 'requirements' });
  });

  it('pauses when the run goes over budget', async () => {
    const { engine } = await setup(new FakeRuntime(6)); // feature budget 10 €
    const run = await engine.create('feature', { slug: 'budget' });
    await engine.step(run.runId); // capture 6 €
    const s = await engine.resolveGate(run.runId, { decision: 'approve' }); // design → 12 €
    expect(s.status).toBe('paused');
    expect(s.usage.costEur).toBe(12);
    const resumed = await engine.resume(run.runId, { budgetEur: 50 });
    expect(resumed).toMatchObject({ status: 'awaiting_gate', currentPhase: 'design' });
  });
});

describe('RunEngine · worktree', () => {
  it('runs code phases and their gates in the run worktree, the rest in the repo', async () => {
    const worktrees = new FakeWorktrees();
    const { engine, store, commands, runtime } = await setup(new FakeRuntime(), new FakeCommands(), worktrees);
    let run = await engine.create('feature', { slug: 'wt' });
    for (let i = 0; i < 10 && run.status !== 'done'; i++) {
      run = run.status === 'awaiting_gate' ? await engine.resolveGate(run.runId, { decision: 'approve' }) : await engine.step(run.runId);
    }
    expect(run.status).toBe('done');
    const wt = join(repo, 'wt', run.runId);
    const cwdOf = (phase: string) => runtime.calls.find((c) => c.phaseId === phase)!.cwd;
    expect(cwdOf('design')).toBe(repo);
    expect(cwdOf('implement')).toBe(wt);
    expect(cwdOf('digest')).toBe(wt);
    expect(commands.cwds).toEqual([wt]); // npm test
    expect((await store.loadState(run.runId)).worktree).toEqual({ path: `wt/${run.runId}`, branch: `telar/${run.runId}`, base: 'abc123' });
    expect((await store.readEvents(run.runId)).filter((e) => e.type === 'worktree.created')).toHaveLength(1);
  });

  it('pauses the run with the reason when the worktree cannot be created', async () => {
    const broken: Worktrees = {
      ensure: async () => {
        throw new Error('no es un repo git');
      },
      resolve: () => repo,
      head: async () => '',
      commit: async () => '',
      numstat: async () => [],
      diff: async () => '',
      resetTo: async () => undefined,
      currentBranch: async () => 'main',
      merge: async () => '',
      remove: async () => undefined,
    };
    const { engine } = await setup(new FakeRuntime(), new FakeCommands(), broken);
    let run = await engine.create('bugfix', { ticket: '7' });
    run = await engine.step(run.runId);
    expect(run.status).toBe('paused');
    expect(run.phases.reproduce).toMatchObject({ status: 'failed', lastError: 'no es un repo git' });
  });
});

describe('RunEngine · bugfix', () => {
  it('passes reproduce only when the test fails (expect_fail)', async () => {
    const { engine } = await setup(undefined, new FakeCommands({ 'npm test -- --run Repro': [1] }));
    const run = await engine.create('bugfix', { ticket: '212' });
    expect(run.title).toBe('bug-212');
    const s = await engine.step(run.runId);
    expect(s.phases.reproduce!.gate).toMatchObject({ result: 'pass', by: 'command' });
    expect(s).toMatchObject({ status: 'awaiting_gate', currentPhase: 'diagnosis' }); // confidence 0.82 < 0.9
  });

  it('fails the run when reproduce cannot reproduce and there is no on_fail', async () => {
    const { engine } = await setup(undefined, new FakeCommands({ 'npm test -- --run Repro': [0] }));
    const run = await engine.create('bugfix', { ticket: '1' });
    const s = await engine.step(run.runId);
    expect(s.status).toBe('failed');
    expect(s.phases.reproduce!.gate!.note).toContain('expected failure');
  });

  it('retries fix 3 times, then goes back to diagnosis with the failure as feedback', async () => {
    const commands = new FakeCommands({ 'npm test -- --run Repro': [1], 'npm test': [1, 1, 1, 1, 0] });
    const { engine, runtime } = await setup(undefined, commands);
    const run = await engine.create('bugfix', { ticket: '212' });
    await engine.step(run.runId);

    let s = await engine.resolveGate(run.runId, { decision: 'approve' }); // diagnosis
    expect(runtime.calls.filter((c) => c.phaseId === 'fix')).toHaveLength(4); // 1 + 3 retries
    expect(s).toMatchObject({ status: 'awaiting_gate', currentPhase: 'diagnosis' });
    expect(s.phases.fix).toMatchObject({ status: 'pending', failures: 0 });
    expect(runtime.calls.at(-1)!.feedback).toContain('Phase "fix" failed 4 time(s)');
    // goto re-enters diagnosis with a fresh session; fix retries reused theirs.
    expect(runtime.calls.at(-1)!.resumeSession).toBeUndefined();
    const fixCalls = runtime.calls.filter((c) => c.phaseId === 'fix');
    expect(fixCalls[0]!.resumeSession).toBeUndefined();
    expect(new Set(fixCalls.slice(1).map((c) => c.resumeSession)).size).toBe(1);
    expect(s.phases.diagnosis!.reentry).toMatchObject({ from: 'fix', failures: 4, reason: expect.stringContaining('npm test exited 1') });

    s = await engine.resolveGate(run.runId, { decision: 'approve' });
    expect(s.status).toBe('done');
    expect(s.phases.diagnosis!.attempts).toBe(2);
    expect(s.phases.diagnosis!.reentry).toBeUndefined();
  });

  it('commits reproduce when it passes its gate', async () => {
    const worktrees = new FakeWorktrees();
    const { engine, store } = await setup(undefined, new FakeCommands({ 'npm test -- --run Repro': [1] }), worktrees);
    const run = await engine.create('bugfix', { ticket: '9' });
    await engine.step(run.runId);
    expect(worktrees.commits).toEqual(['telar: Reproducir']);
    expect((await store.readEvents(run.runId)).find((e) => e.type === 'phase.committed')).toMatchObject({ phase: 'reproduce', commit: 'sha1' });
  });

  it('stops goto loops with the execution guard', async () => {
    const commands = new FakeCommands({ 'npm test -- --run Repro': [1], 'npm test': [1] });
    const runtime = new FakeRuntime(0).script('diagnosis', ...Array(20).fill(withField('diagnosis', { confidence: 0.95 })));
    const { engine } = await setup(runtime, commands);
    const run = await engine.create('bugfix', { ticket: 'loop' });
    const s = await engine.step(run.runId);
    expect(s.status).toBe('failed');
  });
});

describe('RunEngine · refactor', () => {
  it('runs end to end with the fake runtime', async () => {
    const { engine, store, commands } = await setup();
    const run = await engine.create('refactor', { slug: 'CSV export' });
    expect(run.title).toBe('refactor-CSV export');
    let s = await engine.step(run.runId);
    for (let i = 0; i < 10 && s.status === 'awaiting_gate'; i++) s = await engine.resolveGate(run.runId, { decision: 'approve' });
    expect(s.status).toBe('done');
    expect(commands.calls).toEqual(['npm test', 'npm test']); // safety-net, implement
    expect(Object.values(s.phases).every((p) => p.status === 'passed')).toBe(true);
    const files = await readdir(join(store.runDir(run.runId), 'artifacts'));
    for (const a of ['analysis', 'safety-net', 'design', 'tasks', 'implementation', 'digest']) expect(files).toContain(`${a}.json`);
  });

  it('commits the safety net before the first task, so discarding task 1 keeps it', async () => {
    const worktrees = new FakeWorktrees();
    const { engine } = await setup(undefined, undefined, worktrees);
    const run = await engine.create('refactor', { slug: 'net' });
    let s = await engine.step(run.runId); // analysis gate
    for (const phase of ['analysis', 'proposal', 'tasks']) {
      expect(s.currentPhase).toBe(phase);
      s = await engine.resolveGate(run.runId, { decision: 'approve' });
    }
    expect(worktrees.commits[0]).toBe('telar: Red de seguridad');
    expect(s.phases.implement!.tasks!['1']!.base).toBe('sha1'); // HEAD with the safety-net commit

    s = await engine.resolveGate(run.runId, { decision: 'discard' }); // task 1 (task 2 depends on it)
    expect(worktrees.resets).toEqual(['sha1']);
    expect(s.status).toBe('done');
  });
});

describe('RunEngine · hooks', () => {
  const hooked = async (hooks: string) => (await readFile(join(BUNDLED, 'feature.yaml'), 'utf8')).replace(/^phases:/m, `hooks:\n${hooks}\nphases:`);

  it('runs the hook of each event with the run in its environment', async () => {
    const { engine, commands } = await setup();
    const yaml = await hooked("  run.created: notify created\n  gate.waiting: notify waiting");
    const run = await engine.create('feature', { slug: 'login' }, { yaml });
    await engine.step(run.runId);

    const i = commands.calls.indexOf('notify waiting');
    expect(commands.calls).toContain('notify created');
    expect(commands.envs[i]).toEqual({ TELAR_EVENT: 'gate.waiting', TELAR_RUN_ID: run.runId, TELAR_WORKFLOW: 'feature', TELAR_PHASE: 'requirements', TELAR_BRANCH: '' });
    expect(commands.cwds[i]).toBe(repo);
  });

  it('records a failing hook and goes on', async () => {
    const { engine, store, commands } = await setup(undefined, new FakeCommands({ 'notify created': [3] }));
    const run = await engine.create('feature', { slug: 'login' }, { yaml: await hooked('  run.created: notify created') });
    const s = await engine.step(run.runId);

    expect(commands.calls).toContain('notify created');
    expect((await store.readEvents(run.runId)).find((e) => e.type === 'hook.failed')).toMatchObject({ hook: 'run.created', exitCode: 3 });
    expect(s).toMatchObject({ status: 'awaiting_gate', currentPhase: 'requirements' });
  });

  it('never runs hooks of test runs', async () => {
    const commands = new FakeCommands();
    const core = await createTelar({ repoRoot: repo, bundledWorkflowsDir: BUNDLED, runtime: new FakeRuntime(), testRuntime: new FakeRuntime(), commands, worktrees: new FakeWorktrees() });
    const run = await core.engine.create('feature', { slug: 'login' }, { yaml: await hooked('  run.created: release\n  gate.waiting: release'), test: true });
    await core.engine.step(run.runId);
    expect(commands.calls).not.toContain('release');
  });

  it('rejects hooks on events it does not know', async () => {
    const { engine } = await setup();
    await expect(engine.create('feature', { slug: 'login' }, { yaml: await hooked('  phase.started: nope') })).rejects.toThrow(/hooks/);
  });
});
