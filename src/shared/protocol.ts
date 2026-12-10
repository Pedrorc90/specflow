/**
 * Messages between the extension host and the webview. Types only: no runtime code,
 * so both sides (Node CJS bundle and browser ESM bundle) can import it.
 */

export interface PhaseSummary {
  id: string;
  name: string;
  status: 'pending' | 'running' | 'awaiting_gate' | 'passed' | 'failed';
}

export interface RunSummary {
  runId: string;
  title: string;
  workflow: { id: string; name: string; version: number };
  status: 'running' | 'awaiting_gate' | 'paused' | 'done' | 'failed' | 'cancelled';
  currentPhase: { id: string; name: string };
  phases: PhaseSummary[];
  pendingGate?: { type: string; reason?: string };
  costEur: number;
  updatedAt: string;
}

export interface WorkflowSummary {
  id: string;
  name: string;
  version: number;
  description: string;
  phases: { id: string; name: string }[];
}

/** Request/response methods: params → result. */
export interface RpcMethods {
  listRuns: { params: void; result: RunSummary[] };
  listWorkflows: { params: void; result: WorkflowSummary[] };
  newRun: { params: { workflowId?: string }; result: string | undefined };
  getConfig: { params: void; result: FactoryConfig };
}

export type RpcMethod = keyof RpcMethods;

export type WebviewToHost = { kind: 'request'; id: number; method: RpcMethod; params: unknown };

export type HostToWebview =
  | { kind: 'response'; id: number; result?: unknown; error?: string }
  | { kind: 'event'; type: 'runsChanged' }
  | { kind: 'navigate'; route: string };

export interface FactoryConfig {
  /** From the `specflow.weeklyBudgetEur` setting; undefined hides the budget card. */
  weeklyBudgetEur?: number;
}
