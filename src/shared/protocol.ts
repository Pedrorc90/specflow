/**
 * Messages between the Telar server and its clients (CLI, editor extension, UI). Types only: no
 * runtime code, so every side (Node CJS bundles and browser ESM bundle) can import it.
 */

export interface RepoSummary {
  id: string;
  name: string;
  /** Absolute path of the repo root. */
  path: string;
  /** False when the folder is gone; its runs are not listed. */
  available: boolean;
}

export interface PhaseSummary {
  id: string;
  name: string;
  status: 'pending' | 'running' | 'awaiting_gate' | 'passed' | 'failed';
}

export interface RunSummary {
  /** Run ids are only unique inside a repo: address a run with both. */
  repo: { id: string; name: string };
  runId: string;
  title: string;
  workflow: { id: string; name: string; version: number };
  /** `queued`: waiting for its turn in the server. An interrupted run nobody is executing shows as `paused`. */
  status: 'running' | 'queued' | 'awaiting_gate' | 'paused' | 'done' | 'failed' | 'cancelled';
  currentPhase: { id: string; name: string };
  phases: PhaseSummary[];
  /** `subject` is `phase:<id>` or `task:<id>` (per-task review in implement). */
  pendingGate?: { type: string; subject?: string; reason?: string };
  costEur: number;
  updatedAt: string;
  /** Figures for the Factory KPIs; only in run lists. */
  stats?: RunStats;
  /** A trial of a workflow draft with the test runtime: no real agents, no real cost. */
  test?: boolean;
  /** Globs of the project's test files: they never count as deviations. */
  testGlobs?: string[];
}

export interface RunStats {
  /** Tasks accepted, engine fix-up tasks left out. */
  tasksDone: number;
  /** Of those, accepted on their first attempt. */
  tasksFirstTry: number;
  /** Deviations from the design not yet written into it. */
  openDeviations: number;
  /** Creation to the last gate passed, once the run is done. */
  durationMs?: number;
}

/** A phase as the workflow YAML declares it. */
export interface WorkflowPhase {
  id: string;
  name: string;
  kind: string;
  agent: { role: string; model?: string };
  inputs: string[];
  skills: string[];
  tools: string[];
  output: { artifact: string; schema: string; markdown?: string };
  views: string[];
  gate: { type: string; command?: string; expect_fail?: boolean; rubric?: string; threshold?: number; auto_if?: string };
  next?: string;
  on_fail?: { retry: number; goto?: string };
  options: Record<string, unknown>;
}

/** How the last executions of a phase went, in every run of the workflow in the repo. */
export interface PhaseHistory {
  executions: number;
  approved: number;
  /** Needed changes, a retry or a jump back before passing. */
  corrected: number;
  /** Only runs that recorded their cost per phase. */
  avgCostEur?: number;
}

export interface WorkflowDetail {
  summary: WorkflowSummary;
  /** `bundled` ships with Telar; `project` lives in the repo's `.telar/workflows`. */
  origin: 'bundled' | 'project';
  yaml: string;
  defaults: { model: string; max_retries: number; budget_eur?: number };
  phases: WorkflowPhase[];
  history: Record<string, PhaseHistory>;
}

export interface WorkflowProblem {
  /** Where in the workflow (`phases[1].gate.type`); empty for YAML syntax errors. */
  path: string;
  message: string;
  line?: number;
}

export interface WorkflowCheck {
  ok: boolean;
  errors: WorkflowProblem[];
  warnings: WorkflowProblem[];
  /** Keys a run of this YAML needs, when it is valid. */
  inputs?: string[];
  /** The phases as written, also when only references between them fail; absent if the YAML cannot be read. */
  phases?: WorkflowPhase[];
}

/** A change to the list of phases of a workflow. */
export type FlowEdit =
  | { type: 'add'; block: string; after?: string }
  | { type: 'remove'; phaseId: string }
  | { type: 'move'; phaseId: string; by: -1 | 1 };

/** A phase of a registered workflow, offered as a starting point for a new one. */
export interface PhaseBlock {
  key: string;
  kind: string;
  name: string;
  workflowName: string;
}

/** A change made from the phase panel; undefined fields are left alone. */
export interface PhasePatch {
  name?: string;
  /** Empty: use the workflow's default model. */
  model?: string;
  inputs?: string[];
  skills?: string[];
  tools?: string[];
  views?: string[];
  gate?: WorkflowPhase['gate'];
}

export interface WorkflowSummary {
  id: string;
  name: string;
  version: number;
  description: string;
  phases: { id: string; name: string }[];
  /** Keys a new run must provide (besides its description). */
  inputs: string[];
}

/** Request/response methods: params → result. */
export interface RpcMethods {
  listRepos: { params: void; result: RepoSummary[] };
  /** Rejects unless `path` is the root of a git repo. Adding a registered repo returns it unchanged. */
  addRepo: { params: { path: string; name?: string }; result: RepoSummary };
  /** Forgets the repo (nothing is deleted on disk); rejects while it has runs executing or queued. */
  removeRepo: { params: { repoId: string }; result: void };
  /** Without `repoId`: the runs of every repo. */
  listRuns: { params: { repoId?: string }; result: RunSummary[] };
  listWorkflows: { params: { repoId: string }; result: WorkflowSummary[] };
  /** Where the repo's commands come from («.telar/project.yaml», «detectado: Maven»), or why they cannot be told. */
  projectCommands: { params: { repoId: string }; result: { source: string; test: string } | { error: string } };
  getWorkflow: { params: { repoId: string; workflowId: string }; result: WorkflowDetail };
  /** Checks YAML as the server would load it; nothing is written. */
  validateWorkflow: { params: { yaml: string }; result: WorkflowCheck };
  /** Returns `yaml` with one phase changed, keeping the rest of the text as it was; nothing is written. */
  editWorkflowPhase: { params: { yaml: string; phaseId: string; patch: PhasePatch }; result: string };
  /** Phases of the repo's workflows that can be added to another one. */
  listPhaseBlocks: { params: { repoId: string }; result: PhaseBlock[] };
  /** Returns `yaml` with a phase added, removed or moved; `phaseId` is the id an added phase got. Nothing is written. */
  editWorkflowFlow: { params: { repoId: string; yaml: string; edit: FlowEdit }; result: { yaml: string; phaseId?: string } };
  /** Starts a test run of `yaml` (a draft, saved or not) with the test runtime; returns its run id. */
  testWorkflow: { params: { repoId: string; workflowId: string; yaml: string; input: Record<string, string>; description: string }; result: string };
  /** Writes into the repo's `.telar/workflows`; rejects if the file changed since `base` was read or the id changes. */
  saveWorkflow: { params: { repoId: string; workflowId: string; yaml: string; base: string }; result: void };
  /** Creates the run and queues it; returns its id. `input` must cover the workflow's `inputs`. */
  newRun: { params: { repoId: string; workflowId: string; input: Record<string, string>; description: string }; result: string };
  getConfig: { params: void; result: FactoryConfig };
  getRun: { params: { repoId: string; runId: string }; result: RunDetail };
  getArtifact: { params: { repoId: string; runId: string; artifact: string }; result: ArtifactPayload | null };
  /** Returns once the decision is on disk; what comes next is queued and progress arrives as `runsChanged`. */
  resolveGate: { params: { repoId: string; runId: string; decision: 'approve' | 'request_changes' | 'discard'; note?: string }; result: void };
  /** Close a finished run; rejects (with the reason) if the merge cannot be done cleanly. */
  closeRun: { params: { repoId: string; runId: string; branch: 'merge' | 'keep' | 'discard' }; result: void };
  /** Record the implementation deviations in design.json (new version). */
  updateDesign: { params: { repoId: string; runId: string }; result: void };
  /** Copy the digest as a PR description to the clipboard. */
  copyPr: { params: { repoId: string; runId: string }; result: void };
  /** Unified diff of one task (base..commit in the run worktree); null before it produced a commit. */
  getTaskDiff: { params: { repoId: string; runId: string; taskId: number }; result: TaskDiff | null };
  /** Files a task changed, for a native diff editor; null before it produced a commit. */
  getTaskFiles: { params: { repoId: string; runId: string; taskId: number }; result: { commit: string; files: TaskFile[] } | null };
  /** Text of one of them before or after the task. */
  getTaskFile: { params: { repoId: string; runId: string; taskId: number; path: string; side: 'before' | 'after' }; result: string };
  /** Queues a paused or interrupted run. */
  resumeRun: { params: { repoId: string; runId: string }; result: void };
  openArtifact: { params: { repoId: string; runId: string; artifact: string }; result: void };
  /** Opens a repo-relative file (e.g. a design component's file) in the editor. */
  openFile: { params: { repoId: string; path: string; line?: number }; result: void };
  /** Text of a file inside a registered repo, by absolute path: for clients without an editor. */
  readFile: { params: { path: string }; result: FileContent };
  /** `.md` file names in `.telar/context/`, sorted. */
  listContext: { params: { repoId: string }; result: string[] };
  /** Opens `.telar/context/<file>` in the editor (creates it empty if missing). */
  openContext: { params: { repoId: string; file: string }; result: void };
  /** Appends a confirmed learning to `.telar/context/<file>`; rejects on an invalid name. */
  appendContext: { params: { repoId: string; file: string; text: string }; result: void };
  /** This client is an editor working in the repo: it opens the files that clients without one (the web) ask for. */
  attachEditor: { params: { repoId: string }; result: void };
  /** Stops the server. Rejects while runs are executing unless `force`; they resume on the next start. */
  shutdown: { params: { force?: boolean }; result: void };
}

export interface FileContent {
  text: string;
  /** Only the beginning: the file is too big to show. */
  truncated: boolean;
}

export interface TaskFile {
  path: string;
  /** Previous path of a renamed file. */
  oldPath?: string;
  status: 'added' | 'modified' | 'deleted';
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
  /** Hooks of the workflow that failed in this run, newest first. */
  hookFailures: HookFailure[];
  phases: PhaseDetail[];
}

export interface HookFailure {
  at: string;
  hook: string;
  command: string;
  exitCode: number;
  /** Tail of the command's output. */
  output: string;
}

export interface ArtifactPayload {
  json: unknown;
  markdown?: string;
  /** Archived versions (the live one is not included). */
  versions: number[];
}

export type RpcMethod = keyof RpcMethods;

export type RpcHandlers = { [M in RpcMethod]: (params: RpcMethods[M]['params']) => Promise<RpcMethods[M]['result']> };

/** Bumped on incompatible changes; clients refuse to talk to a server with another version. */
export type ProtocolVersion = 1;

export type RpcRequest = { kind: 'request'; id: number; method: RpcMethod; params: unknown };
export type RpcResponse = { kind: 'response'; id: number; result?: unknown; error?: string };
export type RunsChanged = { kind: 'event'; type: 'runsChanged'; repoId: string };

/** Something only the client's editor can do. Paths are absolute and already validated by the host. */
export type EditorAction =
  | { action: 'openFile'; path: string; line?: number }
  | { action: 'openArtifact'; path: string }
  | { action: 'openContext'; path: string }
  | { action: 'copyToClipboard'; text: string }
  | { action: 'notify'; level: 'info' | 'error'; text: string };

export type ServerToClient =
  | { kind: 'welcome'; protocol: number }
  | RpcResponse
  | RunsChanged
  | ({ kind: 'editor' } & EditorAction)
  /** One line of the agents' log. */
  | { kind: 'log'; repoId: string; line: string };

export type WebviewToHost = RpcRequest;

/** What the extension relays to its webview: editor actions are its own business. */
export type HostToWebview = RpcResponse | RunsChanged | { kind: 'navigate'; route: string };

export interface FactoryConfig {
  /** `weeklyBudgetEur` in `~/.telar/config.json`; undefined hides the budget card. */
  weeklyBudgetEur?: number;
  /** Link template the web UI opens files with; empty shows them in the page. */
  editorUrl: string;
}
