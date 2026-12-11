import { useState } from 'react';
import type { Task } from '../../core/spec/coverage';
import type { ArtifactViewProps } from './registry';
import { useRunArtifact } from './useRunArtifact';

type Status = 'pending' | 'running' | 'review' | 'done' | 'discarded';
interface ImplTask {
  id: number;
  status: Status;
  files: { path: string; added: number; removed: number }[];
  acceptanceMet: number;
  acceptanceTotal: number;
  tests: { passed: number; failed: number };
  deviations: { component?: string; file: string; line?: number; description: string; reason: string }[];
}

const STATUS: Record<Status, { icon: string; text: string; tone: string }> = {
  pending: { icon: '○', text: 'pendiente', tone: 'muted' },
  running: { icon: '●', text: 'en curso', tone: 'accent' },
  review: { icon: '⏸', text: 'esperando tu revisión', tone: 'warn' },
  done: { icon: '✓', text: 'hecha', tone: 'ok' },
  discarded: { icon: '–', text: 'descartada', tone: 'muted' },
};

/** Implement phase: the task queue in execution order and what each task changed (diff review comes in H4c). */
export function TaskQueueView({ json, run }: ArtifactViewProps) {
  const impl = (json as { tasks: ImplTask[] }).tasks;
  const plan = useRunArtifact<{ items: Task[] }>(run.summary.runId, 'tasks')?.items ?? [];
  const titleOf = (id: number) => plan.find((t) => t.id === id)?.title ?? (id > 1000 ? 'Corrección tras fallo de la gate' : `Tarea ${id}`);
  const subject = run.summary.pendingGate?.subject ?? '';
  const inReview = subject.startsWith('task:') ? Number(subject.slice(5)) : undefined;
  const [selected, setSelected] = useState<number>();
  const current = impl.find((t) => t.id === (selected ?? inReview)) ?? impl.find((t) => t.status === 'running') ?? [...impl].reverse().find((t) => t.status === 'done') ?? impl[0];
  const done = impl.filter((t) => t.status === 'done').length;

  return (
    <div className="split split-left">
      <aside className="split-side">
        <section className="card">
          <div className="row">
            <h2 className="grow">Cola de tareas</h2>
            <span className="muted small">
              {done}/{impl.length}
            </span>
          </div>
          <ul className="queue">
            {impl.map((t) => {
              const s = STATUS[t.status];
              const deps = plan.find((p) => p.id === t.id)?.dependsOn ?? [];
              return (
                <li key={t.id}>
                  <button type="button" className="queue-item" aria-current={t.id === current?.id} onClick={() => setSelected(t.id)}>
                    <span className={`tone-${s.tone}`} aria-label={s.text}>
                      {s.icon}
                    </span>
                    <span className="grow">
                      <span className="small">
                        {t.id > 1000 ? '↻' : t.id} · {titleOf(t.id)}
                      </span>
                      {t.status === 'review' && <span className="xsmall tone-warn"> · revisar</span>}
                      {t.status === 'pending' && deps.length > 0 && <span className="xsmall muted"> · tras {deps.join(', ')}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </aside>

      {current && (
        <section className="split-main">
          <div className="card">
            <div className="row">
              <h2 className="grow">
                {current.id > 1000 ? '↻' : current.id} · {titleOf(current.id)}
              </h2>
              <span className={`small tone-${STATUS[current.status].tone}`}>{STATUS[current.status].text}</span>
            </div>
            {current.status === 'review' && <p className="small tone-warn">Revisa los cambios y acepta la tarea o pide cambios desde la barra superior.</p>}
            <div className="stats">
              <Stat label="Criterios de aceptación" value={`${current.acceptanceMet} / ${current.acceptanceTotal}`} tone={current.acceptanceMet < current.acceptanceTotal ? 'warn' : 'ok'} />
              <Stat label="Tests" value={`${current.tests.passed} ✓`} tone={current.tests.failed ? 'warn' : 'ok'} hint={current.tests.failed ? `${current.tests.failed} fallando` : undefined} />
              <Stat label="Fiel al diseño" value={current.deviations.length ? `${current.deviations.length} desvío(s)` : 'sí'} tone={current.deviations.length ? 'warn' : 'ok'} />
            </div>
          </div>

          <div className="card">
            <h2>Ficheros</h2>
            {current.files.length === 0 ? (
              <p className="muted small">{current.status === 'pending' ? 'Aún no ha empezado.' : 'Sin cambios registrados.'}</p>
            ) : (
              <ul className="files">
                {current.files.map((f) => (
                  <li key={f.path} className="row small">
                    <span className="mono grow">{f.path}</span>
                    <span className="tone-ok">+{f.added}</span>
                    <span className="tone-err">−{f.removed}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {current.deviations.length > 0 && (
            <div className="card">
              <h2>Desvíos del diseño</h2>
              <ul className="gaps">
                {current.deviations.map((d, i) => (
                  <li key={i} className="small">
                    <span className="tone-warn">⚠ {d.description}</span>
                    <div className="muted xsmall">
                      <span className="mono">
                        {d.file}
                        {d.line ? `:${d.line}` : ''}
                      </span>{' '}
                      · {d.reason}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function Stat({ label, value, tone, hint }: { label: string; value: string; tone?: string; hint?: string }) {
  return (
    <div className="stat">
      <div className="muted xsmall">{label}</div>
      <div className={`strong tone-${tone ?? 'muted'}`}>{value}</div>
      {hint && <div className="xsmall tone-warn">{hint}</div>}
    </div>
  );
}
