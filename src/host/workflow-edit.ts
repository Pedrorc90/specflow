import { isMap, isScalar, isSeq, parseDocument, stringify, type Document, type Pair, type YAMLMap } from 'yaml';
import type { PhasePatch } from '../shared/protocol.js';

type Value = string | number | boolean | string[] | Record<string, string | number | boolean>;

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
  if (Array.isArray(value)) return `[${value.map(scalar).join(', ')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    return entries.length ? `{ ${entries.map(([k, v]) => `${k}: ${scalar(v)}`).join(', ')} }` : '{}';
  }
  // A value on its own line only needs quotes when YAML would read it otherwise.
  const plain = stringify(value, { lineWidth: 0 }).trimEnd();
  return plain.includes('\n') ? JSON.stringify(value) : plain;
}

function scalar(v: string | number | boolean): string {
  if (typeof v !== 'string') return String(v);
  const plain = stringify(v, { lineWidth: 0 }).trimEnd();
  // Quoted like the bundled workflows (commands, expressions) and whenever plain would break `[...]` or `{...}`.
  return /[\s,[\]{}#:"'&*!|>%@`]/.test(v) || plain !== v ? JSON.stringify(v) : v;
}
