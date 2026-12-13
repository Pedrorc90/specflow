import type { ReactNode } from 'react';
import type { PhaseSummary, RunSummary } from '../../shared/protocol';

export type Tone = 'ok' | 'warn' | 'err' | 'accent' | 'muted';

export function Card({ title, aside, children, className = '' }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || aside) && (
        <header className="card-head">
          {title && <h2>{title}</h2>}
          {aside && <span className="muted small">{aside}</span>}
        </header>
      )}
      {children}
    </section>
  );
}

export function StatTile({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: Tone }) {
  return (
    <div className="card stat">
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${tone ? `tone-${tone}` : ''}`}>{value}</div>
      {hint && <div className="muted small">{hint}</div>}
    </div>
  );
}

export function StatusDot({ tone }: { tone: Tone }) {
  return <span className={`dot bg-${tone}`} aria-hidden="true" />;
}

/** Status text never relies on color alone: every state carries an icon. */
export function runStatus(run: RunSummary): { text: string; tone: Tone } {
  switch (run.status) {
    case 'awaiting_gate':
      return { text: '⏸ Esperando revisión', tone: 'warn' };
    case 'running':
      return { text: '● Trabajando', tone: 'accent' };
    case 'queued':
      return { text: '… En cola', tone: 'muted' };
    case 'paused':
      return { text: '⏸ Pausado', tone: 'warn' };
    case 'done':
      return { text: `✓ Cerrado ${relativeDay(run.updatedAt)}`, tone: 'ok' };
    case 'failed':
      return { text: '✕ Fallido', tone: 'err' };
    case 'cancelled':
      return { text: '– Cancelado', tone: 'muted' };
  }
}

export function phaseTone(status: PhaseSummary['status']): Tone {
  if (status === 'passed') return 'ok';
  if (status === 'failed') return 'err';
  if (status === 'pending') return 'muted';
  return 'accent';
}

const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
export const formatEur = (n: number) => eur.format(n);

export function relativeDay(iso: string, now = new Date()): string {
  const day = (d: Date) => Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86_400_000);
  const diff = day(now) - day(new Date(iso));
  if (diff <= 0) return 'hoy';
  if (diff === 1) return 'ayer';
  if (diff < 7) return `hace ${diff} días`;
  return new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
}
