import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentRuntime } from '../agent/runtime.js';
import type { ContextProvider } from '../context/context-provider.js';
import type { SchemaRegistry } from '../schemas/registry.js';
import type { RunStore } from '../store/run-store.js';
import type { Phase, Workflow } from '../workflow/schema.js';
import { DEFAULT_MODEL_ALIASES } from '../agent/models.js';
import { MarkdownRenderer } from './template.js';

export { DEFAULT_MODEL_ALIASES };

export interface PhaseExecutorDeps {
  root: string;
  runtime: AgentRuntime;
  store: RunStore;
  schemas: SchemaRegistry;
  context: ContextProvider;
  modelAliases?: Record<string, string>;
  /** Prompts shipped with the extension; `<root>/prompts/<role>.md` overrides them. */
  bundledPromptsDir?: string;
  /** Renders artifact `.md` files (default: generic render, no templates). */
  markdown?: MarkdownRenderer;
}

export interface ExecuteOptions {
  /** Feedback for the first attempt (gate failure, human change request). */
  feedback?: string;
  /** Provider session of this phase, resumed so the agent remembers earlier attempts. */
  sessionId?: string;
  /** The run's own input (slug, description…), given to the agent as `input`. */
  runInput?: Record<string, string>;
  /** Validate against this schema instead of the phase output (e.g. `task-report` for one task). */
  schemaId?: string;
  /** Inputs added to the phase's own (e.g. `{ task }`). */
  extraInputs?: Record<string, unknown>;
  /** Save the validated output as the phase artifact (default true). */
  save?: boolean;
  /** Merged into every event of this execution (e.g. `{ task: 4 }`). */
  eventTags?: Record<string, unknown>;
  /** Applied to the validated output before saving (e.g. replace LLM numbers with computed ones). */
  transform?: (json: unknown) => unknown | Promise<unknown>;
  /** Overrides the executor's runtime for this execution (test runs). */
  runtime?: AgentRuntime;
}

export type PhaseRun =
  | { ok: true; artifact: unknown; version: number; attempts: number; costEur: number; tokensIn: number; tokensOut: number; sessionId?: string }
  | { ok: false; error: string; attempts: number; costEur: number; tokensIn: number; tokensOut: number; sessionId?: string };

/** Builds the agent request for one phase, validates the output against its schema (retrying with feedback) and saves it. */
export class PhaseExecutor {
  readonly markdown: MarkdownRenderer;

  constructor(private readonly deps: PhaseExecutorDeps) {
    this.markdown = deps.markdown ?? new MarkdownRenderer();
  }

  async execute(runId: string, workflow: Workflow, phase: Phase, cwd: string, options: ExecuteOptions = {}): Promise<PhaseRun> {
    const { store, schemas } = this.deps;
    const runtime = options.runtime ?? this.deps.runtime;
    const schemaId = options.schemaId ?? phase.output.schema;
    const outputSchema = schemas.get(schemaId);
    const inputs = await this.resolveInputs(runId, phase);
    if (options.runInput && Object.keys(options.runInput).length) inputs.input = options.runInput;
    Object.assign(inputs, options.extraInputs);
    const tags = options.eventTags ?? {};
    const shellAllow = [
      ...(Array.isArray(phase.options.shell_allow) ? phase.options.shell_allow.map(String) : []),
      ...(phase.gate.type === 'command' && phase.gate.command ? [phase.gate.command] : []),
    ];
    const systemPrompt = await this.loadPrompt(phase.agent.role);
    const aliases = { ...DEFAULT_MODEL_ALIASES, ...this.deps.modelAliases };
    const modelName = phase.agent.model ?? workflow.defaults.model;
    const model = aliases[modelName] ?? modelName;

    let usage = { costEur: 0, tokensIn: 0, tokensOut: 0 };
    let lastFeedback = options.feedback;
    let sessionId = options.sessionId;
    const maxAttempts = workflow.defaults.max_retries + 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await store.appendEvent(runId, { type: 'agent.started', phase: phase.id, ...tags, attempt, model });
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
          shellAllow,
          skills: phase.skills,
          cwd,
          outputSchema,
          feedback: lastFeedback,
          resumeSession: sessionId,
          onEvent: (e) => void store.appendEvent(runId, { phase: phase.id, ...tags, ...e, type: `agent.${e.type}` }).catch(() => undefined),
        });
        json = result.json;
        sessionId = result.sessionId ?? sessionId;
        usage = {
          costEur: usage.costEur + result.usage.costEur,
          tokensIn: usage.tokensIn + result.usage.tokensIn,
          tokensOut: usage.tokensOut + result.usage.tokensOut,
        };
      } catch (e) {
        const error = `agent error: ${(e as Error).message}`;
        await store.appendEvent(runId, { type: 'agent.failed', phase: phase.id, ...tags, attempt, error });
        return { ok: false, error, attempts: attempt, ...usage, sessionId };
      }

      const validation = schemas.validate(schemaId, json);
      if (validation.ok && options.save === false) {
        return { ok: true, artifact: json, version: 0, attempts: attempt, ...usage, sessionId };
      }
      if (validation.ok) {
        if (options.transform) json = await options.transform(json);
        const version = await store.saveArtifact(runId, phase.output.artifact, json, await this.markdown.render(phase.name, json, phase.output.markdown));
        await store.appendEvent(runId, { type: 'artifact.saved', phase: phase.id, artifact: phase.output.artifact, version });
        return { ok: true, artifact: json, version, attempts: attempt, ...usage, sessionId };
      }

      lastFeedback = `Your previous output did not match the "${schemaId}" schema:\n- ${validation.errors.join('\n- ')}`;
      await store.appendEvent(runId, { type: 'artifact.invalid', phase: phase.id, ...tags, attempt, errors: validation.errors });
    }

    return { ok: false, error: lastFeedback ?? 'invalid output', attempts: maxAttempts, ...usage, sessionId };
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
    return (await this.promptFile(`${role}.md`)) ?? `You are the "${role}" agent of a spec-driven workflow. Return only a JSON artifact that matches the output schema.`;
  }

  /** `prompts/rubrics/<id>.md`, overridable in `.telar/prompts/rubrics/`. */
  async loadRubric(id: string): Promise<string> {
    const text = await this.promptFile(join('rubrics', `${id}.md`));
    if (text === undefined) throw new Error(`rubric "${id}" not found (prompts/rubrics/${id}.md)`);
    return text;
  }

  private async promptFile(file: string): Promise<string | undefined> {
    const read = (dir?: string) => (dir ? readFile(join(dir, file), 'utf8').catch(() => undefined) : Promise.resolve(undefined));
    return (await read(join(this.deps.root, 'prompts'))) ?? (await read(this.deps.bundledPromptsDir));
  }
}
