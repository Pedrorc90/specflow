/**
 * H1 demo: runs a bundled workflow with FakeRuntime in a temp repo, approving every human gate.
 *   npm run demo -- feature
 *   npm run demo -- bugfix
 *   npm run demo -- refactor
 */
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTelar, FakeRuntime, type RunState } from '../src/core/index.js';

const workflowId = process.argv[2] ?? 'feature';
const repo = await mkdtemp(join(tmpdir(), 'telar-demo-'));
await writeFile(join(repo, 'package.json'), '{}'); // an npm project: the workflows name its commands
// Gate commands are simulated: tests "fail" for the bugfix reproduce step (as expected) and pass otherwise.
const commands = { run: async (cmd: string) => ({ exitCode: cmd.includes('repro') ? 1 : 0, output: '' }) };

const { engine, registry, store } = await createTelar({
  repoRoot: repo,
  bundledWorkflowsDir: fileURLToPath(new URL('../workflows', import.meta.url)),
  bundledTemplatesDir: fileURLToPath(new URL('../templates', import.meta.url)),
  runtime: new FakeRuntime(),
  commands,
  worktrees: null, // the demo dir is not a git repo
});

const workflow = registry.get(workflowId).workflow;
const stepper = (s: RunState) =>
  workflow.phases
    .map((p) => {
      const st = s.phases[p.id]!.status;
      return st === 'passed' ? `✓ ${p.name}` : p.id === s.currentPhase ? `[${p.name}]` : `· ${p.name}`;
    })
    .join('  ');

let state = await engine.create(workflowId, { slug: 'demo', ticket: '212' });
console.log(`run ${state.runId}  (${workflow.name} v${workflow.version})\n`);
state = await engine.step(state.runId);

while (state.status === 'awaiting_gate') {
  console.log(`${stepper(state)}\n  ⏸ gate ${state.phases[state.currentPhase]!.pendingGate!.type} → approve\n`);
  state = await engine.resolveGate(state.runId, { decision: 'approve' });
}

console.log(`${stepper(state)}\n\nstatus: ${state.status} · cost: ${state.usage.costEur} € · events: ${(await store.readEvents(state.runId)).length}`);
console.log(`state: ${join(store.runDir(state.runId), 'state.json')}`);
