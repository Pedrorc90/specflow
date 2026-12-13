import { GitWorktrees, type Worktrees } from './git/worktree.js';
import type { AgentRuntime } from './agent/runtime.js';
import { ContextProvider } from './context/context-provider.js';
import type { CommandRunner } from './engine/gates.js';
import { DefaultGateEvaluator } from './engine/gates.js';
import { NodeCommandRunner } from './engine/node-command-runner.js';
import { PhaseExecutor } from './engine/phase-executor.js';
import { MarkdownRenderer } from './engine/template.js';
import { RunEngine } from './engine/run-engine.js';
import { activeStateDir } from './migration/state-dir.js';
import { SchemaRegistry } from './schemas/registry.js';
import { RunStore } from './store/run-store.js';
import type { RunEvent, RunState } from './store/types.js';
import { WorkflowRegistry } from './workflow/registry.js';
import { join } from 'node:path';

export interface TelarOptions {
  /** Repo root; state lives in `<repoRoot>/.telar` (`.specflow` until it is migrated). */
  repoRoot: string;
  /** Directory with workflows bundled in the extension. */
  bundledWorkflowsDir: string;
  runtime: AgentRuntime;
  commands?: CommandRunner;
  knownViews?: ReadonlySet<string>;
  modelAliases?: Record<string, string>;
  /** Directory with the default `<role>.md` prompts shipped with the extension. */
  bundledPromptsDir?: string;
  /** Directory with the default `*.md.hbs` templates; `<repoRoot>/.telar/templates` overrides them. */
  bundledTemplatesDir?: string;
  onChange?: (state: RunState) => void;
  /** Per-run git worktrees for code phases (default: git CLI). `null` runs them in the repo (demo). */
  worktrees?: Worktrees | null;
  onEvent?: (runId: string, event: RunEvent) => void;
}

/** Wires the core with default implementations. */
export async function createTelar(o: TelarOptions) {
  const stateDir = activeStateDir(o.repoRoot);
  const root = join(o.repoRoot, stateDir);
  const registry = new WorkflowRegistry({ knownViews: o.knownViews });
  await registry.loadDir(o.bundledWorkflowsDir);
  await registry.loadDir(join(root, 'workflows'));
  const store = new RunStore(root, o.onEvent);
  const schemas = new SchemaRegistry();
  const context = new ContextProvider(root);
  const executor = new PhaseExecutor({ root, runtime: o.runtime, store, schemas, context, modelAliases: o.modelAliases, bundledPromptsDir: o.bundledPromptsDir, markdown: new MarkdownRenderer([join(root, 'templates'), o.bundledTemplatesDir]) });
  const commands = o.commands ?? new NodeCommandRunner();
  const gates = new DefaultGateEvaluator(commands);
  const worktrees = o.worktrees === null ? undefined : (o.worktrees ?? new GitWorktrees(o.repoRoot, commands, stateDir));
  const engine = new RunEngine({ registry, store, executor, gates, cwd: o.repoRoot, worktrees, onChange: o.onChange });
  return { engine, registry, store, schemas, worktrees, context };
}

export * from './agent/runtime.js';
export { GitWorktrees, WorktreeError, type Worktrees, type WorktreeInfo } from './git/worktree.js';
export { FakeRuntime } from './agent/fake-runtime.js';
export { ClaudeCliRuntime, type ClaudeCliOptions } from './agent/claude-cli-runtime.js';
export { migrateStateDir, migrationStatus } from './migration/migrate.js';
export type { GateDecision } from './engine/run-engine.js';
export type * from './store/types.js';
export type { Workflow, Phase, Gate } from './workflow/schema.js';
