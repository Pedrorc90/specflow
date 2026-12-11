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
}

export interface Usage {
  tokensIn: number;
  tokensOut: number;
  costEur: number;
  budgetEur?: number;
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
  usage: Usage;
}

export type RunEvent = { at: string; type: string; phase?: string } & Record<string, unknown>;
