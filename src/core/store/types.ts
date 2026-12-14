import type { WorktreeInfo } from '../git/worktree.js';

export type RunStatus = 'running' | 'awaiting_gate' | 'paused' | 'done' | 'failed' | 'cancelled';
export type PhaseStatus = 'pending' | 'running' | 'awaiting_gate' | 'passed' | 'failed';
export type GateResult = 'pass' | 'fail' | 'ask';

export interface GateRecord {
  result: 'pass' | 'fail';
  by: string; // human | auto_if | command | none | eval | agent-review
  at: string;
  note?: string;
}

export interface PendingGate {
  type: string;
  subject?: string;
  reason?: string;
}

export interface PhaseState {
  status: PhaseStatus;
  attempts: number;
  /** Gate failures counted against on_fail.retry; reset when the phase is re-entered via goto. */
  failures?: number;
  artifact?: string;
  gate?: GateRecord;
  pendingGate?: PendingGate;
  lastError?: string;
  /** Feedback for the next execution (validation errors, gate failure, human change request). */
  feedback?: string;
  /** Set when a later phase's on_fail.goto sent the run back here; cleared when this phase passes. */
  reentry?: { from: string; failures: number; reason?: string; at: string };
  /** Agent provider session for this phase; resumed on retries and change requests, dropped on goto. */
  session?: string;
  /** Per-task progress of an implement phase driven by tasks.json (key: task id). */
  tasks?: Record<string, TaskState>;
}

export type TaskStatus = 'pending' | 'running' | 'review' | 'done' | 'discarded';

export interface TaskReport {
  status: 'done' | 'blocked';
  summary: string;
  acceptanceMet: number;
  acceptanceTotal: number;
  tests: { passed: number; failed: number };
  deviations: { component?: string; file: string; line?: number; description: string; reason: string }[];
  notes?: string[];
}

export interface TaskState {
  status: TaskStatus;
  attempts: number;
  /** Agent session of this task: resumed when the human requests changes to it. */
  session?: string;
  feedback?: string;
  /** Worktree HEAD before the task's first attempt; its files are diffed from here. */
  base?: string;
  commit?: string;
  files?: { path: string; added: number; removed: number }[];
  report?: TaskReport;
  /** Discarded automatically because the task it depends on was discarded. */
  discardedBecause?: number;
  /** Engine-created task that fixes a failed phase gate (not in tasks.json). */
  fixup?: { title: string; acceptance: string[] };
}

export interface Usage {
  tokensIn: number;
  tokensOut: number;
  costEur: number;
  budgetEur?: number;
}

/** The project commands a run was created with (`.telar/project.yaml` or detected). */
export interface RunProject {
  /** «.telar/project.yaml» or «detectado: Maven». */
  source: string;
  commands: { setup?: string; test: string; test_one?: string };
  /** Globs of test files. */
  tests: string[];
}

export interface RunState {
  runId: string;
  workflow: { id: string; version: number };
  title: string;
  input: Record<string, string>;
  createdAt: string;
  updatedAt: string;
  status: RunStatus;
  currentPhase: string;
  phases: Record<string, PhaseState>;
  worktree?: WorktreeInfo;
  /** How the human closed a finished run: what happened to its branch. */
  closed?: { branch: 'merge' | 'keep' | 'discard'; at: string; into?: string; mergeCommit?: string };
  usage: Usage;
  /** A trial of a workflow draft: its agents are the test runtime, never the real one. */
  test?: boolean;
  /** Snapshot of the project commands, so resuming a run never re-detects them. */
  project?: RunProject;
}

export type RunEvent = { at: string; type: string; phase?: string } & Record<string, unknown>;
