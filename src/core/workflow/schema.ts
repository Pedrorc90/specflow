import { z } from 'zod';

const id = z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be kebab-case');

export const GATE_TYPES = ['human', 'command', 'eval', 'agent-review', 'none'] as const;
export const PHASE_KINDS = ['interview', 'generate', 'plan', 'implement', 'command', 'review', 'digest'] as const;

export const GateSpec = z
  .object({
    type: z.enum(GATE_TYPES),
    command: z.string().optional(),
    /** Fills `{key}` in the command, e.g. `{name}` of `{{commands.test_one}}`. */
    args: z.record(z.string(), z.string()).optional(),
    expect_fail: z.boolean().optional(),
    rubric: z.string().optional(),
    threshold: z.number().min(0).max(1).optional(),
    /** agent-review: the reviewer's model; it must differ from the phase's unless `allow_same_model`. */
    model: z.string().min(1).optional(),
    allow_same_model: z.boolean().optional(),
    auto_if: z.string().optional(),
  })
  .strict()
  .superRefine((g, ctx) => {
    if (g.type === 'command' && !g.command) ctx.addIssue({ code: 'custom', path: ['command'], message: 'required when type=command' });
    if (g.type === 'eval' && !g.rubric) ctx.addIssue({ code: 'custom', path: ['rubric'], message: 'required when type=eval' });
    if (g.type === 'agent-review' && !g.rubric) ctx.addIssue({ code: 'custom', path: ['rubric'], message: 'required when type=agent-review' });
    if (g.type === 'agent-review' && !g.model) ctx.addIssue({ code: 'custom', path: ['model'], message: 'required when type=agent-review' });
  });

export const PhaseSpec = z
  .object({
    id,
    name: z.string().min(1),
    kind: z.enum(PHASE_KINDS),
    agent: z.object({ role: z.string().min(1), model: z.string().optional() }).strict(),
    inputs: z.array(z.string()).default([]),
    skills: z.array(z.string()).default([]),
    tools: z.array(z.string()).default([]),
    output: z.object({ artifact: id, schema: z.string().min(1), markdown: z.string().optional() }).strict(),
    views: z.array(z.string()).default(['generic']),
    gate: GateSpec.default({ type: 'none' }),
    next: z.string().optional(),
    on_fail: z.object({ retry: z.number().int().min(0).default(0), goto: z.string().optional() }).strict().optional(),
    options: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

/** Run events a workflow can hook a shell command to. */
export const HOOK_EVENTS = ['run.created', 'gate.waiting', 'task.accepted', 'run.done', 'run.failed', 'run.closed'] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

export const WorkflowSpec = z
  .object({
    id,
    version: z.number().int().min(1),
    name: z.string().min(1),
    description: z.string().default(''),
    run_naming: z.string().default('{{input.slug}}'),
    defaults: z
      .object({
        model: z.string().default('claude-sonnet'),
        max_retries: z.number().int().min(0).default(2),
        budget_eur: z.number().positive().optional(),
      })
      .strict()
      .default({ model: 'claude-sonnet', max_retries: 2 }),
    /** Code phases (implement, digest) run in a per-run git worktree; `setup` runs once when it is created. */
    worktree: z.object({ setup: z.string().min(1).optional() }).strict().optional(),
    /** Shell command per run event; it runs in the run's worktree (or the repo) with TELAR_* variables. */
    hooks: z.partialRecord(z.enum(HOOK_EVENTS), z.string().min(1)).optional(),
    phases: z.array(PhaseSpec).min(1),
  })
  .strict();

export type Workflow = z.infer<typeof WorkflowSpec>;
export type Phase = z.infer<typeof PhaseSpec>;
export type Gate = z.infer<typeof GateSpec>;
