import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { LineCounter, parseDocument } from 'yaml';
import { loadWorkflow, type WorkflowIssue } from '../core/index.js';
import type { WorkflowCheck, WorkflowProblem } from '../shared/protocol.js';
import { workflowInputs } from './run-summary.js';

/** Validates a workflow as the server would load it, pointing every problem to its line when it can. */
export function checkWorkflow(yaml: string): WorkflowCheck & { id?: string } {
  const r = loadWorkflow(yaml);
  const withLines = (issues: WorkflowIssue[]) => issues.map((i) => locate(yaml, i));
  return r.ok ? { ok: true, errors: [], warnings: withLines(r.warnings), id: r.workflow.id, phases: r.workflow.phases, inputs: workflowInputs(r.workflow) } : { ok: false, errors: withLines(r.errors), warnings: withLines(r.warnings), phases: r.parsed?.phases };
}

export interface SaveTarget {
  repoPath: string;
  workflowId: string;
  /** Where the registry loaded it from, and whether that is the repo's own copy. */
  source: string;
  origin: 'bundled' | 'project';
}

/**
 * Writes a workflow into the repo. A bundled one becomes a project copy that overrides it in this repo only.
 * `base` is the YAML the editor started from: if the file changed since, nothing is written.
 */
export async function saveWorkflowFile(target: SaveTarget, yaml: string, base: string): Promise<void> {
  const check = checkWorkflow(yaml);
  if (!check.ok) throw new Error(`El workflow tiene errores: ${check.errors.map((e) => `${e.line ? `línea ${e.line}: ` : ''}${e.message}`).join('; ')}`);
  if (check.id !== target.workflowId) throw new Error(`El id no puede cambiar al guardar («${target.workflowId}» → «${check.id}»).`);

  const file = target.origin === 'project' ? target.source : join(target.repoPath, '.telar', 'workflows', `${target.workflowId}.yaml`);
  const onDisk = await readFile(file, 'utf8').catch(() => undefined);
  const expected = target.origin === 'project' ? base : undefined;
  if (onDisk !== expected) throw new Error('El workflow ha cambiado en disco mientras lo editabas. Recarga la página y vuelve a aplicar tus cambios.');

  await mkdir(dirname(file), { recursive: true });
  const tmp = `${resolve(file)}.${process.pid}.tmp`;
  await writeFile(tmp, yaml, 'utf8');
  await rename(tmp, file);
}

/** `phases[1].gate.type` → the line of that node, or of the closest parent the YAML has. */
function locate(yaml: string, issue: WorkflowIssue): WorkflowProblem {
  const explicit = /^line (\d+)$/.exec(issue.path);
  if (explicit) return { path: '', message: issue.message, line: Number(explicit[1]) };
  const lines = new LineCounter();
  const doc = parseDocument(yaml, { lineCounter: lines });
  const segments = [...issue.path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)].map((m) => (m[2] !== undefined ? Number(m[2]) : m[1]!));
  for (let n = segments.length; n > 0; n--) {
    const node = doc.getIn(segments.slice(0, n), true) as { range?: [number, number, number] } | undefined;
    if (node?.range) return { ...issue, line: lines.linePos(node.range[0]).line };
  }
  return { ...issue };
}
