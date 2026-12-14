import { useEffect, useState } from 'react';
import type { Task } from '../../core/spec/coverage';
import { filesOutsideDesign } from '../../core/spec/deviations';
import type { DesignArtifact } from '../../core/spec/diagrams';
import type { TaskDiff } from '../../shared/protocol';
import { DiffView } from '../components/DiffView';
import type { RunRef } from '../router';
import { call } from '../rpc';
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
export function TaskQueueView({ json, run, runRef }: ArtifactViewProps) {
  const impl = (json as { tasks: ImplTask[] }).tasks;
  const plan = useRunArtifact<{ items: Task[] }>(runRef, 'tasks')?.items ?? [];
  const design = useRunArtifact<DesignArtifact>(runRef, 'design');
  const [tab, setTab] = useState<'summary' | 'diff'>('summary');
  const titleOf = (id: number) => plan.find((t) => t.id === id)?.title ?? (id > 1000 ? 'Corrección tras fallo de la gate' : `Tarea ${id}`);
  const subject = run.summary.pendingGate?.subject ?? '';
  const inReview = subject.startsWith('task:') ? Number(subject.slice(5)) : undefined;
  const [selected, setSelected] = useState<number>();
  const current = impl.find((t) => t.id === (selected ?? inReview)) ?? impl.find((t) => t.status === 'running') ?? [...impl].reverse().find((t) => t.status === 'done') ?? impl[0];
  const done = impl.filter((t) => t.status === 'done').length;
  const outside = current && design ? filesOutsideDesign(current.files, design, run.summary.testGlobs) : [];
  const diff = useTaskDiff(runRef, tab === 'diff' ? current : undefined);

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
              <div className="tabs" role="tablist">
                <button type="button" role="tab" className="tab" aria-selected={tab === 'summary'} onClick={() => setTab('summary')}>
                  Resumen
                </button>
                <button type="button" role="tab" className="tab" aria-selected={tab === 'diff'} onClick={() => setTab('diff')}>
                  Diff
                </button>
              </div>
            </div>
            {current.status === 'review' && <p className="small tone-warn">Revisa los cambios y acepta la tarea o pide cambios desde la barra superior.</p>}
            <div className="stats">
              <Stat label="Criterios de aceptación" value={`${current.acceptanceMet} / ${current.acceptanceTotal}`} tone={current.acceptanceMet < current.acceptanceTotal ? 'warn' : 'ok'} />
              <Stat label="Tests" value={`${current.tests.passed} ✓`} tone={current.tests.failed ? 'warn' : 'ok'} hint={current.tests.failed ? `${current.tests.failed} fallando` : undefined} />
              <Stat label="Fiel al diseño" value={current.deviations.length ? `${current.deviations.length} desvío(s)` : 'sí'} tone={current.deviations.length ? 'warn' : 'ok'} />
            </div>
          </div>

          {tab === 'diff' && (
            <div className="card">
              {diff === undefined ? (
                <p className="muted small">Cargando diff…</p>
              ) : diff === null ? (
                <p className="muted small">Esta tarea todavía no tiene commit en la rama del run.</p>
              ) : (
                <DiffView repoId={runRef.repoId} diff={diff.diff} worktreePath={diff.worktreePath} outside={outside} />
              )}
            </div>
          )}

          {tab === 'summary' && (
          <div className="card">
            <h2>Ficheros</h2>
            {current.files.length === 0 ? (
              <p className="muted small">{current.status === 'pending' ? 'Aún no ha empezado.' : 'Sin cambios registrados.'}</p>
            ) : (
              <ul className="files">
                {current.files.map((f) => (
                  <li key={f.path} className="row small">
                    <span className="mono grow">{f.path}</span>
                    {outside.includes(f.path) && <span className="chip chip-warn">fuera del diseño</span>}
                    <span className="tone-ok">+{f.added}</span>
                    <span className="tone-err">−{f.removed}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          )}

          {tab === 'summary' && (current.deviations.length > 0 || outside.length > 0) && (
            <div className="card">
              <h2>Desvíos del diseño</h2>
              {outside.length > 0 && (
                <p className="small tone-warn">
                  ⚠ Tocó {outside.length} fichero(s) que ningún componente del diseño menciona: <span className="mono">{outside.join(', ')}</span>
                </p>
              )}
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

/** Loads a task's diff when asked; reloads when the task gets a new commit (its files change). */
function useTaskDiff({ repoId, runId }: RunRef, task: ImplTask | undefined): TaskDiff | null | undefined {
  const [diff, setDiff] = useState<TaskDiff | null>();
  const key = task ? `${task.id}:${task.status}:${task.files.map((f) => `${f.path}${f.added}${f.removed}`).join()}` : '';
  useEffect(() => {
    if (!task) return;
    let alive = true;
    setDiff(undefined);
    call('getTaskDiff', { repoId, runId, taskId: task.id }).then(
      (d) => alive && setDiff(d),
      () => alive && setDiff(null),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoId, runId, key]);
  return diff;
}
