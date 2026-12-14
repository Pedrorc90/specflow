import type { Phase } from '../workflow/schema.js';
import type { GateOutcome } from './gates.js';

export interface Review {
  verdict: 'pass' | 'fail' | 'unsure';
  score: number;
  findings: { severity: 'high' | 'medium' | 'low'; description: string; ref?: string }[];
  summary: string;
}

/** Read-only: the reviewer looks, it never changes the phase's work. */
export const REVIEWER_TOOLS = ['fs.read', 'search', 'git.diff'];

export const DEFAULT_THRESHOLD = 0.8;

/** Artifact id of a phase's review, versioned like any other. */
export const reviewArtifactId = (phase: Phase) => `${phase.id}.review`;

/** The reviewer runs as a phase of its own: same inputs as the reviewed phase, its own model, a fresh session. */
export function reviewerPhase(phase: Phase): Phase {
  return {
    id: reviewArtifactId(phase),
    name: `${phase.name} · revisión`,
    kind: 'review',
    agent: { role: 'reviewer', model: phase.gate.model },
    inputs: phase.inputs,
    skills: [],
    tools: REVIEWER_TOOLS,
    output: { artifact: reviewArtifactId(phase), schema: 'review' },
    views: ['generic'],
    gate: { type: 'none' },
    options: {},
  };
}

/**
 * pass with score ≥ threshold → pass; fail → fail (findings become the phase's feedback);
 * anything else — unsure, a low-scored pass, no review at all — goes to a human. Never a silent pass.
 */
export function decideReview(review: Review | undefined, threshold: number, error?: string): GateOutcome {
  if (!review) return { result: 'ask', by: 'agent-review', reason: `El revisor no dio una revisión válida: ${error ?? 'sin salida'}` };
  const score = `score ${review.score.toFixed(2)}`;
  if (review.verdict === 'pass' && review.score >= threshold) return { result: 'pass', by: 'agent-review', reason: `${score} · ${review.summary}` };
  if (review.verdict === 'fail') return { result: 'fail', by: 'agent-review', reason: `${review.summary}\n${formatFindings(review)}` };
  const why = review.verdict === 'unsure' ? 'El revisor no está seguro' : `El revisor aprueba con ${score}, por debajo del umbral ${threshold}`;
  return { result: 'ask', by: 'agent-review', reason: `${why}: ${review.summary}` };
}

const ORDER = { high: 0, medium: 1, low: 2 } as const;

export function formatFindings(review: Review): string {
  return [...review.findings]
    .sort((a, b) => ORDER[a.severity] - ORDER[b.severity])
    .map((f) => `- [${f.severity}] ${f.description}${f.ref ? ` (${f.ref})` : ''}`)
    .join('\n');
}
