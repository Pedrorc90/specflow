/**
 * Diagrams derived from design.json (never written by the LLM): which ones to offer and their Mermaid code.
 * Every id/label coming from the artifact is sanitized, because one stray quote or semicolon breaks Mermaid.
 */
import type { Task } from './coverage.js';

export interface DesignArtifact {
  summary: string;
  decisions: { title: string; rationale: string }[];
  components: { id: string; name: string; kind: string; isNew: boolean; files: string[]; requirements: string[] }[];
  links: { from: string; to: string; label?: string }[];
  flows: { id: string; name: string; participants: string[]; steps: { from: string; to: string; message: string; requirements?: string[] }[] }[];
  entities: { name: string; fields: { name: string; type: string }[]; relations: { to: string; kind: '1-1' | '1-n' | 'n-n' }[] }[];
  states: { name: string; states: string[]; transitions: { from: string; to: string; on: string }[] }[];
  impact: { newFiles: number; modifiedFiles: number; newDependencies: string[] };
  risks: string[];
}

export type DiagramKind = 'components' | 'sequence' | 'er' | 'state';

export interface DiagramSuggestion {
  /** `components`, `flow:<id>`, `er`, `state:<name>` */
  id: string;
  kind: DiagramKind;
  title: string;
  reason: string;
}

/** Offers only the diagrams the design has data for (see ARCHITECTURE.md › Diagramas derivados del diseño). */
export function suggestDiagrams(d: DesignArtifact): DiagramSuggestion[] {
  const out: DiagramSuggestion[] = [];
  if (d.components.length >= 2) {
    const added = d.components.filter((c) => c.isNew).length;
    out.push({ id: 'components', kind: 'components', title: 'Componentes', reason: `${d.components.length} módulos, ${added} nuevos` });
  }
  for (const f of d.flows) {
    if (f.participants.length >= 2 && f.steps.length) {
      out.push({ id: `flow:${f.id}`, kind: 'sequence', title: `Secuencia ${f.name}`, reason: `${f.participants.length} participantes intercambian ${f.steps.length} mensajes` });
    }
  }
  if (d.entities.length) {
    const relations = d.entities.reduce((n, e) => n + e.relations.length, 0);
    out.push({ id: 'er', kind: 'er', title: `Modelo: ${d.entities.map((e) => e.name).join(', ')}`, reason: `${d.entities.length} entidades, ${relations} relaciones` });
  }
  for (const s of d.states) {
    if (s.states.length) out.push({ id: `state:${s.name}`, kind: 'state', title: `Estados: ${s.name}`, reason: 'Hay un ciclo de vida' });
  }
  return out;
}

export type NodeStatus = 'done' | 'running' | 'pending' | 'new';

export interface MermaidDiagram {
  code: string;
  /** Mermaid node id → design component id, to make nodes clickable. */
  nodes: Record<string, string>;
}

/** Status per component from the tasks that touch it and their implementation status. */
export function componentStatus(
  d: DesignArtifact,
  tasks: Task[] = [],
  implementation: { id: number; status: string }[] = [],
): Record<string, NodeStatus> {
  const statusOf = (id: number) => implementation.find((t) => t.id === id)?.status ?? 'pending';
  const out: Record<string, NodeStatus> = {};
  for (const c of d.components) {
    const st = tasks.filter((t) => t.components.includes(c.id)).map((t) => statusOf(t.id));
    if (st.length && st.every((s) => s === 'done' || s === 'discarded')) out[c.id] = 'done';
    else if (st.some((s) => s === 'running' || s === 'review' || s === 'done')) out[c.id] = 'running';
    else out[c.id] = c.isNew ? 'new' : 'pending';
  }
  return out;
}

export function toMermaid(d: DesignArtifact, diagramId: string, status: Record<string, NodeStatus> = {}): MermaidDiagram {
  if (diagramId === 'components') return componentsDiagram(d, status);
  if (diagramId === 'er') return { code: erDiagram(d), nodes: {} };
  if (diagramId.startsWith('flow:')) {
    const flow = d.flows.find((f) => f.id === diagramId.slice(5));
    if (flow) return { code: sequenceDiagram(d, flow), nodes: {} };
  }
  if (diagramId.startsWith('state:')) {
    const sm = d.states.find((s) => s.name === diagramId.slice(6));
    if (sm) return { code: stateDiagram(sm), nodes: {} };
  }
  throw new Error(`Unknown diagram "${diagramId}"`);
}

// ---------------------------------------------------------------------------

/** Stable Mermaid-safe identifiers: [A-Za-z0-9_], never a reserved word, unique per diagram. */
function idFactory(prefix: string) {
  const used = new Map<string, string>();
  const taken = new Set<string>();
  return (raw: string): string => {
    const hit = used.get(raw);
    if (hit) return hit;
    let id = `${prefix}${raw.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'x'}`;
    for (let n = 2; taken.has(id); n++) id = `${id}_${n}`;
    used.set(raw, id);
    taken.add(id);
    return id;
  };
}

/** Text inside Mermaid quotes / message bodies: entity-encode the characters that end or confuse statements. */
export function mermaidText(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .trim()
    // Single pass: a second replace would re-encode the `#`/`;` of entities already emitted.
    .replace(/[#";<>{}[\]|`]/g, (c) => (c === '"' ? '#quot;' : `#${c.charCodeAt(0)};`));
}

function componentsDiagram(d: DesignArtifact, status: Record<string, NodeStatus>): MermaidDiagram {
  const id = idFactory('c_');
  const nodes: Record<string, string> = {};
  const lines = ['flowchart LR'];
  for (const c of d.components) {
    const nid = id(c.id);
    nodes[nid] = c.id;
    const reqs = c.requirements.length ? ` · ${c.requirements.join(' ')}` : '';
    lines.push(`  ${nid}["${mermaidText(`${c.name} (${c.kind})${reqs}`)}"]:::${status[c.id] ?? (c.isNew ? 'new' : 'pending')}`);
  }
  const known = new Set(d.components.map((c) => c.id));
  for (const l of d.links) {
    if (!known.has(l.from) || !known.has(l.to)) continue; // links to unknown ids would create phantom nodes
    lines.push(`  ${id(l.from)} -->${l.label ? `|"${mermaidText(l.label)}"|` : ''} ${id(l.to)}`);
  }
  lines.push(
    '  classDef done stroke-width:2px',
    '  classDef running stroke-width:2px',
    '  classDef pending stroke-width:1px',
    '  classDef new stroke-width:1px,stroke-dasharray:5 4',
  );
  return { code: lines.join('\n'), nodes };
}

function sequenceDiagram(d: DesignArtifact, flow: DesignArtifact['flows'][number]): string {
  const id = idFactory('p_');
  const nameOf = (pid: string) => d.components.find((c) => c.id === pid)?.name ?? pid;
  const lines = ['sequenceDiagram', '  autonumber'];
  const participants = [...new Set([...flow.participants, ...flow.steps.flatMap((s) => [s.from, s.to])])];
  for (const p of participants) lines.push(`  participant ${id(p)} as ${mermaidText(nameOf(p))}`);
  for (const s of flow.steps) {
    const reqs = s.requirements?.length ? ` · ${s.requirements.join(' ')}` : '';
    lines.push(`  ${id(s.from)}->>${id(s.to)}: ${mermaidText(s.message + reqs)}`);
  }
  return lines.join('\n');
}

const ER_REL: Record<string, string> = { '1-1': '||--||', '1-n': '||--o{', 'n-n': '}o--o{' };

function erDiagram(d: DesignArtifact): string {
  const id = idFactory('E_');
  const word = (s: string) => s.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'x';
  const lines = ['erDiagram'];
  for (const e of d.entities) {
    lines.push(`  ${id(e.name)}["${mermaidText(e.name)}"] {`);
    for (const f of e.fields) lines.push(`    ${word(f.type)} ${word(f.name)}`);
    lines.push('  }');
  }
  const known = new Set(d.entities.map((e) => e.name));
  for (const e of d.entities) {
    for (const r of e.relations) {
      if (known.has(r.to)) lines.push(`  ${id(e.name)} ${ER_REL[r.kind] ?? '||--o{'} ${id(r.to)} : "${r.kind}"`);
    }
  }
  return lines.join('\n');
}

function stateDiagram(sm: DesignArtifact['states'][number]): string {
  const id = idFactory('s_');
  const lines = ['stateDiagram-v2'];
  for (const s of sm.states) lines.push(`  state "${mermaidText(s)}" as ${id(s)}`);
  if (sm.states[0]) lines.push(`  [*] --> ${id(sm.states[0])}`);
  for (const t of sm.transitions) lines.push(`  ${id(t.from)} --> ${id(t.to)} : ${mermaidText(t.on)}`);
  return lines.join('\n');
}
