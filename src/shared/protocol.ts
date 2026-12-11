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
  /** `subject` is `phase:<id>` or `task:<id>` (per-task review in implement). */
  pendingGate?: { type: string; subject?: string; reason?: string };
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
  getRun: { params: { runId: string }; result: RunDetail };
  getArtifact: { params: { runId: string; artifact: string }; result: ArtifactPayload | null };
  /** Returns immediately; the engine keeps running in the host and progress arrives as `runsChanged`. */
  resolveGate: { params: { runId: string; decision: 'approve' | 'request_changes' | 'discard'; note?: string }; result: void };
  /** Close a finished run; rejects (with the reason) if the merge cannot be done cleanly. */
  closeRun: { params: { runId: string; branch: 'merge' | 'keep' | 'discard' }; result: void };
  /** Record the implementation deviations in design.json (new version). */
  updateDesign: { params: { runId: string }; result: void };
  /** Copy the digest as a PR description to the clipboard. */
  copyPr: { params: { runId: string }; result: void };
  /** Unified diff of one task (base..commit in the run worktree); null before it produced a commit. */
  getTaskDiff: { params: { runId: string; taskId: number }; result: TaskDiff | null };
  resumeRun: { params: { runId: string }; result: void };
  openArtifact: { params: { runId: string; artifact: string }; result: void };
  /** Opens a repo-relative file (e.g. a design component's file) in the editor. */
  openFile: { params: { path: string }; result: void };
  /** `.md` file names in `.specflow/context/`, sorted. */
  listContext: { params: void; result: string[] };
  /** Opens `.specflow/context/<file>` in the editor (creates it empty if missing). */
  openContext: { params: { file: string }; result: void };
  /** Appends a confirmed learning to `.specflow/context/<file>`; rejects on an invalid name. */
  appendContext: { params: { file: string; text: string }; result: void };
}

export interface TaskDiff {
  diff: string;
  /** Repo-relative worktree folder, to open the task's files from the run branch. */
  worktreePath: string;
  base: string;
  commit: string;
}

export interface PhaseDetail {
  id: string;
  name: string;
  kind: string;
  views: string[];
  artifact: string;
  gateType: string;
  status: PhaseSummary['status'];
  attempts: number;
  gate?: { result: 'pass' | 'fail'; by: string; at: string; note?: string };
  lastError?: string;
  /** The run came back to this phase because a later phase exhausted its retries (on_fail.goto). */
  reentry?: { from: string; failures: number; reason?: string };
}

export interface RunDetail {
  summary: RunSummary;
  /** The run's own input (slug, description…). */
  input: Record<string, string>;
  /** Git worktree of the run, once a code phase created it. */
  worktree?: { path: string; branch: string; base: string; dirtyBase?: boolean };
  /** Set once the human closed the finished run. */
  closed?: { branch: 'merge' | 'keep' | 'discard'; at: string; into?: string; mergeCommit?: string };
  /** Branch of the main checkout: where «Fusionar» would merge. */
  currentBranch?: string;
  phases: PhaseDetail[];
}

export interface ArtifactPayload {
  json: unknown;
  markdown?: string;
  /** Archived versions (the live one is not included). */
  versions: number[];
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
