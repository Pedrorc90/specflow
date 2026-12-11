import type { JsonSchema } from '../schemas/registry.js';

export type AgentEvent =
  | { type: 'step'; text: string }
  | { type: 'tool_call'; tool: string; input?: unknown }
  | { type: 'tokens'; tokensIn: number; tokensOut: number }
  | { type: 'permission_request'; action: string; detail?: string }
  | { type: 'permission_denied'; tool: string; input?: unknown }
  | { type: 'warning'; text: string };

export interface AgentRequest {
  runId: string;
  phaseId: string;
  role: string;
  /** Concrete model id (aliases already resolved). */
  model: string;
  systemPrompt: string;
  /** Resolved inputs: artifact JSON by id, and `context/<file>` → text. */
  inputs: Record<string, unknown>;
  tools: string[];
  /** Extra shell commands the agent may run (prefix match), on top of read-only git. */
  shellAllow: string[];
  skills: string[];
  cwd: string;
  outputSchema: JsonSchema;
  /** Validation errors from the previous attempt or human change requests. */
  feedback?: string;
  /** Resume this provider session (same phase: retries, change requests) instead of starting fresh. */
  resumeSession?: string;
  onEvent(event: AgentEvent): void;
}

export interface AgentResult {
  json: unknown;
  usage: { tokensIn: number; tokensOut: number; costEur: number };
  /** Provider session id, persisted so the same phase can resume it. */
  sessionId?: string;
}

export interface AgentRuntime {
  run(request: AgentRequest): Promise<AgentResult>;
}
