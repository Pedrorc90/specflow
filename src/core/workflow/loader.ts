import { parse, YAMLParseError } from 'yaml';
import type { ZodError } from 'zod';
import { parseExpression, ExpressionError } from '../expr/expr.js';
import { COMMAND_KEYS, commandRefs } from '../project/project.js';
import { DEFAULT_MODEL_ALIASES } from '../agent/models.js';
import { WorkflowSpec, type Workflow } from './schema.js';

export interface WorkflowIssue {
  path: string;
  message: string;
}

export type LoadResult =
  | { ok: true; workflow: Workflow; warnings: WorkflowIssue[] }
  /** `parsed`: the workflow when only cross-references failed (an editor can still draw it). */
  | { ok: false; errors: WorkflowIssue[]; warnings: WorkflowIssue[]; parsed?: Workflow };

export interface LoadOptions {
  /** View ids known to the UI; unknown views produce a warning and fall back to `generic`. */
  knownViews?: ReadonlySet<string>;
}

export class WorkflowLoadError extends Error {
  constructor(
    readonly source: string,
    readonly issues: WorkflowIssue[],
  ) {
    super(`Invalid workflow ${source}:\n` + issues.map((i) => `  ${i.path}: ${i.message}`).join('\n'));
  }
}

export function loadWorkflow(yamlText: string, options: LoadOptions = {}): LoadResult {
  let raw: unknown;
  try {
    raw = parse(yamlText);
  } catch (e) {
    const err = e as YAMLParseError;
    const line = err.linePos?.[0]?.line;
    return { ok: false, errors: [{ path: line ? `line ${line}` : '(yaml)', message: err.message }], warnings: [] };
  }

  const parsed = WorkflowSpec.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: zodIssues(parsed.error), warnings: [] };

  const workflow = parsed.data;
  const { errors, warnings } = checkSemantics(workflow, options);
  return errors.length ? { ok: false, errors, warnings, parsed: workflow } : { ok: true, workflow, warnings };
}

/** Like loadWorkflow but throws a readable WorkflowLoadError. */
export function loadWorkflowOrThrow(yamlText: string, source: string, options?: LoadOptions): Workflow {
  const r = loadWorkflow(yamlText, options);
  if (!r.ok) throw new WorkflowLoadError(source, r.errors);
  return r.workflow;
}

function zodIssues(error: ZodError): WorkflowIssue[] {
  return error.issues.map((i) => ({ path: formatPath(i.path), message: i.message }));
}

function formatPath(path: PropertyKey[]): string {
  return path.reduce<string>((acc, p) => (typeof p === 'number' ? `${acc}[${p}]` : acc ? `${acc}.${String(p)}` : String(p)), '') || '(root)';
}

function checkSemantics(wf: Workflow, options: LoadOptions) {
  const errors: WorkflowIssue[] = [];
  const warnings: WorkflowIssue[] = [];
  const phaseIds = new Set<string>();
  const produced = new Set<string>();

  const checkCommand = (text: string | undefined, path: string, args?: Record<string, string>) => {
    for (const key of commandRefs(text ?? '')) {
      if (!(COMMAND_KEYS as readonly string[]).includes(key)) errors.push({ path, message: `unknown command "commands.${key}" (known: ${COMMAND_KEYS.join(', ')})` });
      else if (key === 'test_one' && !args?.name) errors.push({ path, message: '"commands.test_one" needs the test name in the gate: args: { name: ... }' });
    }
  };
  checkCommand(wf.worktree?.setup, 'worktree.setup');

  wf.phases.forEach((phase, i) => {
    const at = (field: string) => `phases[${i}].${field}`;

    if (phaseIds.has(phase.id)) errors.push({ path: at('id'), message: `duplicate phase id "${phase.id}"` });
    phaseIds.add(phase.id);

    for (const input of phase.inputs) {
      if (input.startsWith('context/')) continue;
      if (!produced.has(input)) {
        errors.push({ path: at('inputs'), message: `"${input}" is not produced by an earlier phase (nor is it context/*)` });
      }
    }
    produced.add(phase.output.artifact);
    checkCommand(phase.gate.command, at('gate.command'), phase.gate.args);

    if (phase.gate.type === 'agent-review' && phase.gate.model && !phase.gate.allow_same_model) {
      const generator = phase.agent.model ?? wf.defaults.model;
      if (modelId(phase.gate.model) === modelId(generator)) {
        errors.push({ path: at('gate.model'), message: `the reviewer uses the same model as the phase ("${generator}"); pick another or set allow_same_model: true` });
      }
    }

    if (phase.gate.auto_if) {
      try {
        parseExpression(phase.gate.auto_if);
      } catch (e) {
        if (!(e instanceof ExpressionError)) throw e;
        errors.push({ path: at('gate.auto_if'), message: e.message });
      }
    }

    if (options.knownViews) {
      for (const view of phase.views) {
        if (!options.knownViews.has(view)) warnings.push({ path: at('views'), message: `unknown view "${view}", "generic" will be used` });
      }
    }
  });

  wf.phases.forEach((phase, i) => {
    if (phase.next && !phaseIds.has(phase.next)) {
      errors.push({ path: `phases[${i}].next`, message: `phase "${phase.next}" does not exist` });
    }
    const goto = phase.on_fail?.goto;
    if (goto && !phaseIds.has(goto)) {
      errors.push({ path: `phases[${i}].on_fail.goto`, message: `phase "${goto}" does not exist` });
    }
  });

  return { errors, warnings };
}

const modelId = (name: string) => DEFAULT_MODEL_ALIASES[name] ?? name;
