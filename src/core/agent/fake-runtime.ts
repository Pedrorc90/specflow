import type { AgentRequest, AgentResult, AgentRuntime } from './runtime.js';
import { SAMPLE_ARTIFACTS } from './fixtures.js';

type Scripted = unknown | ((req: AgentRequest) => unknown);

/**
 * Deterministic runtime for tests and demos. For each phase it first consumes scripted
 * outputs (queued with `script`), then falls back to the sample artifact for the phase's schema.
 */
export class FakeRuntime implements AgentRuntime {
  readonly calls: AgentRequest[] = [];
  private readonly queues = new Map<string, Scripted[]>();

  constructor(private readonly costPerCall = 0.1) {}

  script(phaseId: string, ...outputs: Scripted[]): this {
    this.queues.set(phaseId, [...(this.queues.get(phaseId) ?? []), ...outputs]);
    return this;
  }

  async run(req: AgentRequest): Promise<AgentResult> {
    this.calls.push(req);
    req.onEvent({ type: 'step', text: `fake ${req.role} working on ${req.phaseId}` });

    const queued = this.queues.get(req.phaseId)?.shift();
    const json =
      queued !== undefined
        ? typeof queued === 'function' ? (queued as (r: AgentRequest) => unknown)(req) : queued
        : structuredClone(SAMPLE_ARTIFACTS[schemaId(req)]);
    if (json === undefined) throw new Error(`FakeRuntime has no sample for schema "${schemaId(req)}"`);

    req.onEvent({ type: 'tokens', tokensIn: 1000, tokensOut: 500 });
    const sessionId = req.resumeSession ?? `fake-${req.phaseId}-${this.calls.length}`;
    return { json, usage: { tokensIn: 1000, tokensOut: 500, costEur: this.costPerCall }, sessionId };
  }
}

function schemaId(req: AgentRequest): string {
  return String(req.outputSchema.$id ?? req.phaseId);
}
