import type { PhaseDetail, RunDetail } from '../../shared/protocol';
import type { RunRef } from '../router';
import { GenericArtifact } from '../views/GenericArtifact';
import { useRunArtifact } from '../views/useRunArtifact';

interface Review {
  verdict: 'pass' | 'fail' | 'unsure';
  score: number;
  findings: { severity: 'high' | 'medium' | 'low' }[];
  summary: string;
}

const VERDICT = { pass: ['✓ Aprueba', 'ok'], fail: ['✕ Rechaza', 'err'], unsure: ['? No está seguro', 'warn'] } as const;

/** agent-review gate: the reviewer's last review (`<phase>.review`), shown before a human decides. */
export function ReviewPanel({ runRef, run, phase }: { runRef: RunRef; run: RunDetail; phase: PhaseDetail }) {
  const review = useRunArtifact<Review>(runRef, `${phase.id}.review`);
  if (!review) return null;
  const [label, tone] = VERDICT[review.verdict] ?? ['?', 'warn'];
  const count = (s: string) => review.findings.filter((f) => f.severity === s).length;
  return (
    <details className={`notice notice-${tone === 'ok' ? 'ok' : tone}`} open={phase.status === 'awaiting_gate'}>
      <summary>
        <strong>Revisión del agente: {label}</strong> · score {review.score.toFixed(2)} · hallazgos: {count('high')} altos, {count('medium')} medios, {count('low')} bajos
      </summary>
      <GenericArtifact json={review} run={run} runRef={runRef} phase={phase} awaitingGate={false} />
    </details>
  );
}
