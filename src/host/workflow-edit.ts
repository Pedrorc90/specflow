import { isMap, isScalar, isSeq, parseDocument, stringify, type Document, type Pair, type YAMLMap } from 'yaml';
import type { Phase } from '../core/index.js';
import type { FlowEdit, PhasePatch } from '../shared/protocol.js';

type Scalar = string | number | boolean;
type Value = Scalar | Value[] | { [key: string]: Value };

/**
 * Applies a panel edit to one phase of a workflow, touching only the text of the values that change:
 * comments, spacing and every other line stay byte for byte. An undefined field is left alone;
 * an empty list or a null model removes the key so the workflow's default applies.
 */
export function editPhase(yaml: string, phaseId: string, patch: PhasePatch): string {
  let text = yaml;
  const apply = (path: string[], value: Value | null) => {
    text = setIn(text, phaseId, path, value);
  };
  if (patch.name !== undefined) apply(['name'], patch.name);
  if (patch.model !== undefined) apply(['agent', 'model'], patch.model || null);
  for (const key of ['inputs', 'skills', 'tools', 'views'] as const) {
    const list = patch[key];
    if (list !== undefined) apply([key], list.length ? list : null);
  }
  if (patch.gate !== undefined) {
    const gate = Object.fromEntries(Object.entries(patch.gate).filter(([, v]) => v !== undefined && v !== '' && v !== false));
    apply(['gate'], gate as Record<string, string | number | boolean>);
  }
  return text;
}

function setIn(yaml: string, phaseId: string, path: string[], value: Value | null): string {
  const doc = parseDocument(yaml, { keepSourceTokens: true });
  const phase = findPhase(doc, phaseId);
  const [key, sub] = path as [string, string?];
  const pair = phase.items.find((p) => isScalar(p.key) && p.key.value === key);

  if (sub) {
    // Only `agent.model`: rewrite the agent map, which workflows write inline.
    if (!pair || !isMap(pair.value)) throw new Error(`La fase «${phaseId}» no tiene «${key}».`);
    const map = (pair.value as YAMLMap).toJSON() as Record<string, string>;
    if (value === null) delete map[sub];
    else map[sub] = value as string;
    return replaceValue(yaml, pair, map);
  }
  if (value === null) return pair ? removePair(yaml, pair) : yaml;
  return pair ? replaceValue(yaml, pair, value) : insertPair(yaml, phase, key, value);
}

function findPhase(doc: Document, phaseId: string): YAMLMap {
  const phases = doc.get('phases');
  const phase = isSeq(phases) ? phases.items.find((p) => isMap(p) && p.get('id') === phaseId) : undefined;
  if (!phase) throw new Error(`No hay ninguna fase «${phaseId}» en el workflow.`);
  return phase as YAMLMap;
}

const range = (node: unknown): [number, number] => {
  const r = (node as { range?: [number, number, number] }).range;
  if (!r) throw new Error('No se puede editar este nodo del YAML.');
  return [r[0], r[1]];
};

function replaceValue(yaml: string, pair: Pair, value: Value): string {
  const [start, end] = range(pair.value);
  return yaml.slice(0, start) + render(value) + yaml.slice(end);
}

/** Removes the key's lines, as long as nothing else shares them. */
function removePair(yaml: string, pair: Pair): string {
  const [keyStart] = range(pair.key);
  const [, valueEnd] = range(pair.value);
  const lineStart = yaml.lastIndexOf('\n', keyStart - 1) + 1;
  const lineEnd = yaml.indexOf('\n', valueEnd);
  if (yaml.slice(lineStart, keyStart).trim() !== '' && yaml.slice(lineStart, keyStart).trim() !== '-') throw new Error('No se puede quitar una clave que comparte línea.');
  if (yaml.slice(lineStart, keyStart).trim() === '-') throw new Error('No se puede quitar la primera clave de una fase.');
  return yaml.slice(0, lineStart) + yaml.slice(lineEnd < 0 ? yaml.length : lineEnd + 1);
}

/** A new key goes on its own line at the end of the phase, indented like the others. */
function insertPair(yaml: string, phase: YAMLMap, key: string, value: Value): string {
  const last = phase.items.at(-1)!;
  // Every key of the phase starts in the same column, the first one right after its `- `.
  const [keyStart] = range(phase.items[0]!.key);
  const indent = keyStart - (yaml.lastIndexOf('\n', keyStart - 1) + 1);
  const [, lastEnd] = range(last.value ?? last.key);
  const lineEnd = yaml.indexOf('\n', lastEnd);
  const at = lineEnd < 0 ? yaml.length : lineEnd + 1;
  const line = `${' '.repeat(indent)}${key}: ${render(value)}\n`;
  return yaml.slice(0, at) + (lineEnd < 0 ? '\n' : '') + line + yaml.slice(at);
}

/** Inline YAML in the bundled workflows' style: `[a, b]` and `{ a: b }`. */
function render(value: Value): string {
  if (typeof value === 'object') return inline(value);
  // A value on its own line only needs quotes when YAML would read it otherwise.
  const plain = stringify(value, { lineWidth: 0 }).trimEnd();
  return plain.includes('\n') ? JSON.stringify(value) : plain;
}

function inline(value: Value): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    return entries.length ? `{ ${entries.map(([k, v]) => `${k}: ${inline(v)}`).join(', ')} }` : '{}';
  }
  return scalar(value);
}

function scalar(v: Scalar): string {
  if (typeof v !== 'string') return String(v);
  const plain = stringify(v, { lineWidth: 0 }).trimEnd();
  // Quoted like the bundled workflows (commands, expressions) and whenever plain would break `[...]` or `{...}`.
  return /[\s,[\]{}#:"'&*!|>%@`]/.test(v) || plain !== v ? JSON.stringify(v) : v;
}

/**
 * Adds, removes or moves a whole phase. The phases' text is cut into one chunk per phase (with the comments
 * right above it) and put back in the new order with the same separation, so nothing else changes.
 * `add` inserts `block` after `after` (or at the end) and returns the id it got.
 */
export function editFlow(yaml: string, edit: FlowEdit, block?: Phase): { yaml: string; phaseId?: string } {
  const doc = parseDocument(yaml);
  const seq = doc.get('phases');
  if (!isSeq(seq) || !seq.items.length) throw new Error('El workflow no tiene fases.');
  const items = seq.items as YAMLMap[];
  const ids = items.map((p) => String(p.get('id')));

  const starts = items.map((item) => chunkStart(yaml, range(item)[0]));
  const lastEnd = lineEnd(yaml, range(items.at(-1)!)[1]);
  const chunks = starts.map((start, i) => yaml.slice(start, starts[i + 1] ?? lastEnd));
  const cores = chunks.map((c) => c.replace(/\s+$/, ''));
  const gap = chunks.length > 1 ? chunks[0]!.slice(cores[0]!.length) : '\n\n';
  const trailing = chunks.at(-1)!.slice(cores.at(-1)!.length);
  const index = (id: string) => {
    const i = ids.indexOf(id);
    if (i < 0) throw new Error(`No hay ninguna fase «${id}» en el workflow.`);
    return i;
  };

  let phaseId: string | undefined;
  if (edit.type === 'remove') {
    if (cores.length === 1) throw new Error('Un workflow necesita al menos una fase.');
    cores.splice(index(edit.phaseId), 1);
  } else if (edit.type === 'move') {
    const from = index(edit.phaseId);
    const to = from + edit.by;
    if (to < 0 || to >= cores.length) return { yaml };
    [cores[from], cores[to]] = [cores[to]!, cores[from]!];
  } else {
    if (!block) throw new Error(`No existe el bloque «${edit.block}».`);
    const at = edit.after ? index(edit.after) + 1 : cores.length;
    const dash = range(items[0]!)[0] - 2 - (yaml.lastIndexOf('\n', range(items[0]!)[0] - 1) + 1);
    const phase = uniquePhase(block, ids, items.map((p) => String((p.get('output') as YAMLMap | undefined)?.get('artifact'))));
    phaseId = phase.id;
    cores.splice(at, 0, renderPhase(phase, ' '.repeat(Math.max(0, dash))));
  }
  return { yaml: yaml.slice(0, starts[0]) + cores.join(gap) + trailing + yaml.slice(lastEnd), phaseId };
}

/** Start of the line of `- `, moved up over the comment lines right above it. */
function chunkStart(yaml: string, itemStart: number): number {
  let start = yaml.lastIndexOf('\n', itemStart - 1) + 1;
  while (start > 0) {
    const prev = yaml.lastIndexOf('\n', start - 2) + 1;
    if (!yaml.slice(prev, start).trim().startsWith('#')) break;
    start = prev;
  }
  return start;
}

const lineEnd = (yaml: string, at: number) => {
  const end = yaml.indexOf('\n', Math.max(at - 1, 0));
  return end < 0 ? yaml.length : end + 1;
};

/** A copy whose id and artifact do not clash, without references to phases of another workflow. */
function uniquePhase(block: Phase, ids: string[], artifacts: string[]): Phase {
  const free = (base: string, taken: string[]) => {
    if (!taken.includes(base)) return base;
    let n = 2;
    while (taken.includes(`${base}-${n}`)) n++;
    return `${base}-${n}`;
  };
  const { next: _next, on_fail, ...rest } = block;
  return {
    ...rest,
    id: free(block.id, ids),
    output: { ...block.output, artifact: free(block.output.artifact, artifacts) },
    ...(on_fail?.retry ? { on_fail: { retry: on_fail.retry } } : {}),
  };
}

/** A phase in the bundled workflows' layout: one key per line, values inline. */
function renderPhase(phase: Phase, indent: string): string {
  const pad = `${indent}  `;
  const lines: string[] = [];
  const put = (key: string, value: Value | undefined) => {
    if (value === undefined || (Array.isArray(value) && !value.length) || (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length)) return;
    lines.push(`${lines.length ? pad : `${indent}- `}${key}: ${render(value)}`);
  };
  put('id', phase.id);
  put('name', phase.name);
  put('kind', phase.kind);
  put('agent', phase.agent as Value);
  put('inputs', phase.inputs);
  put('skills', phase.skills);
  put('tools', phase.tools);
  put('output', phase.output as Value);
  put('views', phase.views);
  put('gate', phase.gate as Value);
  put('on_fail', phase.on_fail as Value | undefined);
  put('options', phase.options as Value);
  return lines.join('\n');
}
