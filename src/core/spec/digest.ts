import type { Requirement, Task } from './coverage.js';
import type { DesignArtifact } from './diagrams.js';

export interface ImplementationArtifact {
  tasks: {
    id: number;
    status: string;
    files: { path: string; added: number; removed: number }[];
    tests: { passed: number; failed: number };
    deviations: { component?: string; file: string; line?: number; description: string; reason: string }[];
  }[];
}

export interface DigestArtifact {
  schema: string;
  oneLiner: string;
  stats: { tasks: string; requirements: string; added: number; removed: number; files: number; tests: number };
  deviations: { description: string; reason: string; designUpdated: boolean }[];
  reviewerNotes: string[];
  risks: string[];
  debt: { title: string; outOfScope?: boolean }[];
  learnings: { text: string; targetContextFile: string }[];
  traceability: { requirement: string; files: string[] }[];
}

/**
 * Digest numbers computed from artifacts and git, never from the LLM.
 * `branchFiles` (numstat of the whole run branch) wins over summing per-task stats, which can overlap.
 */
export function digestStats(
  plan: Task[],
  impl: ImplementationArtifact,
  /** Undefined when the workflow has nothing to cover (bugfix): the figure is «—». */
  requirements: Pick<Requirement, 'id'>[] | undefined,
  branchFiles?: { path: string; added: number; removed: number }[],
): DigestArtifact['stats'] {
  const planned = impl.tasks.filter((t) => t.status !== 'discarded');
  const done = new Set(impl.tasks.filter((t) => t.status === 'done').map((t) => t.id));
  const covered = (requirements ?? []).filter((r) => plan.some((t) => done.has(t.id) && t.requirements.includes(r.id)));
  const files = branchFiles ?? mergeFiles(impl.tasks.flatMap((t) => t.files));
  // Each task reports the whole suite after its change: the last finished task holds the final count.
  const last = impl.tasks.filter((t) => t.status === 'done').at(-1);
  return {
    tasks: `${planned.filter((t) => done.has(t.id)).length}/${planned.length}`,
    requirements: requirements ? `${covered.length}/${requirements.length}` : '—',
    added: files.reduce((n, f) => n + f.added, 0),
    removed: files.reduce((n, f) => n + f.removed, 0),
    files: files.length,
    tests: last?.tests.passed ?? 0,
  };
}

function mergeFiles(files: { path: string; added: number; removed: number }[]) {
  const byPath = new Map<string, { path: string; added: number; removed: number }>();
  for (const f of files) {
    const cur = byPath.get(f.path) ?? { path: f.path, added: 0, removed: 0 };
    byPath.set(f.path, { path: f.path, added: cur.added + f.added, removed: cur.removed + f.removed });
  }
  return [...byPath.values()];
}

/** Records each implementation deviation as a design decision (new design version); returns undefined if there is nothing new. */
export function designWithDeviations(design: DesignArtifact, deviations: { description: string; reason: string }[]): DesignArtifact | undefined {
  const title = (d: { description: string }) => `Desvío en implementación: ${d.description}`;
  const known = new Set(design.decisions.map((d) => d.title));
  const added = deviations.filter((d) => !known.has(title(d))).map((d) => ({ title: title(d), rationale: d.reason }));
  return added.length ? { ...design, decisions: [...design.decisions, ...added] } : undefined;
}

/** Pull-request description in GitHub-flavoured markdown. */
export function prMarkdown(title: string, d: DigestArtifact, branch?: string): string {
  const s = d.stats;
  const list = (items: string[]) => items.map((i) => `- ${i}`).join('\n');
  const sections: [string, string][] = [
    ['Resumen', `${d.oneLiner}\n\n${s.tasks} tareas · ${s.requirements === '—' ? '' : `${s.requirements} requisitos · `}+${s.added} −${s.removed} en ${s.files} ficheros · ${s.tests} tests ✓`],
    ['Para quien lo revise', list(d.reviewerNotes)],
    ['Desvíos del diseño', list(d.deviations.map((x) => `${x.description} — ${x.reason}${x.designUpdated ? ' (diseño actualizado)' : ''}`))],
    ['Riesgos', list(d.risks)],
    ['Deuda / siguientes pasos', d.debt.map((x) => `- [ ] ${x.title}${x.outOfScope ? ' (fuera de alcance)' : ''}`).join('\n')],
    ['Trazabilidad', list(d.traceability.map((t) => `**${t.requirement}** → ${t.files.map((f) => `\`${f}\``).join(', ')}`))],
  ];
  const body = sections
    .filter(([, text]) => text.trim())
    .map(([h, text]) => `## ${h}\n\n${text}`)
    .join('\n\n');
  return `# ${title}\n\n${body}\n\n---\nGenerado por Telar${branch ? ` desde \`${branch}\`` : ''}.\n`;
}
