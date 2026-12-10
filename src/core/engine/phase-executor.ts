import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentRuntime } from '../agent/runtime.js';
import type { ContextProvider } from '../context/context-provider.js';
import type { SchemaRegistry } from '../schemas/registry.js';
import type { RunStore } from '../store/run-store.js';
import type { Phase, Workflow } from '../workflow/schema.js';
import { renderMarkdown } from './markdown.js';

export const DEFAULT_MODEL_ALIASES: Record<string, string> = {
  'claude-opus': 'claude-opus-5-5',
  'claude-sonnet': 'claude-sonnet-5-5',
  'claude-haiku': 'claude-haiku-5-5',
};

export interface PhaseExecutorDeps {
  root: string;
  runtime: AgentRuntime;
  store: RunStore;
  schemas: SchemaRegistry;
  context: ContextProvider;
  modelAliases?: Record<string, string>;
}

export type PhaseRun =
  | { ok: true; artifact: unknown; version: number; attempts: number; costEur: number; tokensIn: number; tokensOut: number }
  | { ok: false; error: string; attempts: number; costEur: number; tokensIn: number; tokensOut: number };

/** Builds the agent request for one phase, validates the output against its schema (retrying with feedback) and saves it. */
export class PhaseExecutor {
  constructor(private readonly deps: PhaseExecutorDeps) {}

  async execute(runId: string, workflow: Workflow, phase: Phase, cwd: string, feedback?: string): Promise<PhaseRun> {
    const { runtime, store, schemas } = this.deps;
    const outputSchema = schemas.get(phase.output.schema);
    const inputs = await this.resolveInputs(runId, phase);
    const systemPrompt = await this.loadPrompt(phase.agent.role);
    const aliases = { ...DEFAULT_MODEL_ALIASES, ...this.deps.modelAliases };
    const modelName = phase.agent.model ?? workflow.defaults.model;
    const model = aliases[modelName] ?? modelName;

    let usage = { costEur: 0, tokensIn: 0, tokensOut: 0 };
    let lastFeedback = feedback;
    const maxAttempts = workflow.defaults.max_retries + 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await store.appendEvent(runId, { type: 'agent.started', phase: phase.id, attempt, model });
      let json: unknown;
      try {
        const result = await runtime.run({
          runId,
          phaseId: phase.id,
          role: phase.agent.role,
          model,
          systemPrompt,
          inputs,
          tools: phase.tools,
          skills: phase.skills,
          cwd,
          outputSchema,
          feedback: lastFeedback,
          onEvent: (e) => void store.appendEvent(runId, { phase: phase.id, ...e, type: `agent.${e.type}` }).catch(() => undefined),
        });
        json = result.json;
        usage = {
          costEur: usage.costEur + result.usage.costEur,
          tokensIn: usage.tokensIn + result.usage.tokensIn,
          tokensOut: usage.tokensOut + result.usage.tokensOut,
        };
      } catch (e) {
        const error = `agent error: ${(e as Error).message}`;
        await store.appendEvent(runId, { type: 'agent.failed', phase: phase.id, attempt, error });
        return { ok: false, error, attempts: attempt, ...usage };
      }

      const validation = schemas.validate(phase.output.schema, json);
      if (validation.ok) {
        const version = await store.saveArtifact(runId, phase.output.artifact, json, renderMarkdown(phase.name, json));
        await store.appendEvent(runId, { type: 'artifact.saved', phase: phase.id, artifact: phase.output.artifact, version });
        return { ok: true, artifact: json, version, attempts: attempt, ...usage };
      }

      lastFeedback = `Your previous output did not match the "${phase.output.schema}" schema:\n- ${validation.errors.join('\n- ')}`;
      await store.appendEvent(runId, { type: 'artifact.invalid', phase: phase.id, attempt, errors: validation.errors });
    }

    return { ok: false, error: lastFeedback ?? 'invalid output', attempts: maxAttempts, ...usage };
  }

  private async resolveInputs(runId: string, phase: Phase): Promise<Record<string, unknown>> {
    const inputs: Record<string, unknown> = {};
    for (const input of phase.inputs) {
      if (input.startsWith('context/')) Object.assign(inputs, await this.deps.context.resolve(input));
      else if (await this.deps.store.hasArtifact(runId, input)) inputs[input] = await this.deps.store.loadArtifact(runId, input);
    }
    return inputs;
  }

  private async loadPrompt(role: string): Promise<string> {
    const custom = await readFile(join(this.deps.root, 'prompts', `${role}.md`), 'utf8').catch(() => undefined);
    return custom ?? `You are the "${role}" agent of a spec-driven workflow. Return only a JSON artifact that matches the output schema.`;
  }
}
