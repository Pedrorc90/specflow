/**
 * Pure traceability helpers over spec artifacts (capture → requirements → tasks).
 * No I/O: shared by the webview views and, later, the digest.
 */

export interface CaptureArtifact {
  goal: string;
  users: string[];
  constraints: string[];
  outOfScope: string[];
  answers: { question: string; answer: string }[];
  gaps: string[];
  clarity: number;
}

export interface Requirement {
  id: string;
  title: string;
  story: string;
  criteria: { when: string; then: string }[];
  priority: 'must' | 'should' | 'could';
  status: 'draft' | 'approved' | 'needs_input';
  question?: string;
  sourceCapture: string[];
}

export interface RequirementsArtifact {
  items: Requirement[];
  conflicts: { contextFile: string; requirement: string; description: string }[];
}

export interface Task {
  id: number;
  title: string;
  requirements: string[];
  components: string[];
  dependsOn: number[];
  acceptance: string[];
  tests?: string[];
}

export interface CaptureCoverageRow {
  /** Capture reference as requirements cite it: `goal`, `users[0]`, `constraints[1]`, `answers[2]`. */
  ref: string;
  label: string;
  text: string;
  requirements: string[];
}

const CAPTURE_LABELS: Record<string, string> = { goal: 'Objetivo', users: 'Usuario', constraints: 'Restricción', answers: 'Respuesta' };

/** Which requirements cite each point of the capture (out-of-scope items and open gaps are not expected to be covered). */
export function captureCoverage(capture: CaptureArtifact, requirements: Requirement[]): CaptureCoverageRow[] {
  const points: Omit<CaptureCoverageRow, 'requirements'>[] = [
    { ref: 'goal', label: CAPTURE_LABELS.goal!, text: capture.goal },
    ...capture.users.map((t, i) => ({ ref: `users[${i}]`, label: CAPTURE_LABELS.users!, text: t })),
    ...capture.constraints.map((t, i) => ({ ref: `constraints[${i}]`, label: CAPTURE_LABELS.constraints!, text: t })),
    ...capture.answers.map((a, i) => ({ ref: `answers[${i}]`, label: CAPTURE_LABELS.answers!, text: `${a.question} → ${a.answer}` })),
  ];
  return points.map((p) => ({
    ...p,
    requirements: requirements.filter((r) => r.sourceCapture.some((s) => citesRef(s, p.ref))).map((r) => r.id),
  }));
}

/** `constraints` (no index) cites every constraint; `constraints[1]` only that one. Whitespace-tolerant. */
function citesRef(citation: string, ref: string): boolean {
  const c = citation.replace(/\s+/g, '');
  if (c === ref) return true;
  const field = ref.replace(/\[\d+\]$/, '');
  return c === field;
}

export interface RequirementCoverageRow {
  id: string;
  title: string;
  tasks: number[];
}

/** Tasks covering each requirement; an empty `tasks` list means the requirement has no task yet. */
export function requirementCoverage(requirements: Requirement[], tasks: Task[]): RequirementCoverageRow[] {
  return requirements.map((r) => ({ id: r.id, title: r.title, tasks: tasks.filter((t) => t.requirements.includes(r.id)).map((t) => t.id) }));
}

/**
 * Topological layers of the task DAG: layer 0 has no dependencies, layer n depends only on earlier layers.
 * Tasks in a cycle (or depending on unknown ids) are returned in `blocked`.
 */
export function taskLayers(tasks: Task[]): { layers: Task[][]; blocked: Task[] } {
  const done = new Set<number>();
  const layers: Task[][] = [];
  let remaining = [...tasks];
  while (remaining.length) {
    const ready = remaining.filter((t) => t.dependsOn.every((d) => done.has(d)));
    if (!ready.length) break;
    layers.push(ready);
    ready.forEach((t) => done.add(t.id));
    remaining = remaining.filter((t) => !done.has(t.id));
  }
  return { layers, blocked: remaining };
}
