import type { AgentRuntime } from './agent/runtime.js';
import { ContextProvider } from './context/context-provider.js';
import type { CommandRunner } from './engine/gates.js';
import { DefaultGateEvaluator } from './engine/gates.js';
import { NodeCommandRunner } from './engine/node-command-runner.js';
import { PhaseExecutor } from './engine/phase-executor.js';
import { RunEngine } from './engine/run-engine.js';
import { SchemaRegistry } from './schemas/registry.js';
import { RunStore } from './store/run-store.js';
import type { RunEvent, RunState } from './store/types.js';
import { WorkflowRegistry } from './workflow/registry.js';
import { join } from 'node:path';

export interface SpecflowOptions {
  /** Repo root; state lives in `<repoRoot>/.specflow`. */
  repoRoot: string;
  /** Directory with workflows bundled in the extension. */
  bundledWorkflowsDir: string;
  runtime: AgentRuntime;
  commands?: CommandRunner;
  knownViews?: ReadonlySet<string>;
  modelAliases?: Record<string, string>;
  /** Directory with the default `<role>.md` prompts shipped with the extension. */
  bundledPromptsDir?: string;
  onChange?: (state: RunState) => void;
  onEvent?: (runId: string, event: RunEvent) => void;
}

/** Wires the core with default implementations. */
export async function createSpecflow(o: SpecflowOptions) {
  const root = join(o.repoRoot, '.specflow');
  const registry = new WorkflowRegistry({ knownViews: o.knownViews });
  await registry.loadDir(o.bundledWorkflowsDir);
  await registry.loadDir(join(root, 'workflows'));
  const store = new RunStore(root, o.onEvent);
  const schemas = new SchemaRegistry();
  const executor = new PhaseExecutor({ root, runtime: o.runtime, store, schemas, context: new ContextProvider(root), modelAliases: o.modelAliases, bundledPromptsDir: o.bundledPromptsDir });
  const gates = new DefaultGateEvaluator(o.commands ?? new NodeCommandRunner());
  const engine = new RunEngine({ registry, store, executor, gates, cwd: o.repoRoot, onChange: o.onChange });
  return { engine, registry, store, schemas };
}

export * from './agent/runtime.js';
export { FakeRuntime } from './agent/fake-runtime.js';
export { ClaudeCliRuntime, type ClaudeCliOptions } from './agent/claude-cli-runtime.js';
export type { GateDecision } from './engine/run-engine.js';
export type * from './store/types.js';
export type { Workflow, Phase, Gate } from './workflow/schema.js';
