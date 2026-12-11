import { requirementCoverage, taskLayers, type RequirementsArtifact, type Task } from '../../core/spec/coverage';
import { StatTile } from '../components/ui';
import type { ArtifactViewProps } from './registry';
import { useRunArtifact } from './useRunArtifact';

type TaskStatus = 'pending' | 'running' | 'review' | 'done' | 'discarded';
interface Implementation {
  tasks: { id: number; status: TaskStatus; files: { added: number; removed: number }[]; tests: { passed: number; failed: number } }[];
}

const STATUS: Record<TaskStatus, { icon: string; text: string; tone: string }> = {
  pending: { icon: '○', text: 'pendiente', tone: 'muted' },
  running: { icon: '●', text: 'en curso', tone: 'accent' },
  review: { icon: '⏸', text: 'en revisión', tone: 'warn' },
  done: { icon: '✓', text: 'hecha', tone: 'ok' },
  discarded: { icon: '–', text: 'descartada', tone: 'muted' },
};

/** Spec overview + task board in dependency order; colored by implementation status once it exists. */
export function TasksView({ json, run }: ArtifactViewProps) {
  const tasks = (json as { items: Task[] }).items;
  const requirements = useRunArtifact<RequirementsArtifact>(run.summary.runId, 'requirements');
  const implementation = useRunArtifact<Implementation>(run.summary.runId, 'implementation');
  const statusOf = (id: number): TaskStatus => implementation?.tasks.find((t) => t.id === id)?.status ?? 'pending';

  const coverage = requirements ? requirementCoverage(requirements.items, tasks) : [];
  const uncovered = coverage.filter((c) => c.tasks.length === 0);
  const { layers, blocked } = taskLayers(tasks);
  const done = tasks.filter((t) => statusOf(t.id) === 'done').length;
  const implTasks = implementation?.tasks ?? [];
  const added = implTasks.flatMap((t) => t.files).reduce((n, f) => n + f.added, 0);
  const removed = implTasks.flatMap((t) => t.files).reduce((n, f) => n + f.removed, 0);
  const failed = implTasks.reduce((n, t) => n + t.tests.failed, 0);
  const passed = implTasks.reduce((n, t) => n + t.tests.passed, 0);

  return (
    <div className="split">
      <section className="split-main">
        <div className="stats">
          <StatTile label="Progreso" value={`${done} / ${tasks.length}`} hint={implementation ? 'tareas hechas' : 'sin implementar aún'} />
          <StatTile
            label="Requisitos cubiertos"
            value={requirements ? `${coverage.length - uncovered.length} / ${coverage.length}` : '—'}
            tone={uncovered.length ? 'warn' : 'ok'}
            hint={uncovered.length ? `${uncovered.length} sin tarea asignada` : 'todos con tarea'}
          />
          <StatTile label="Cambios" value={implementation ? `+${added} −${removed}` : '—'} hint={implementation ? 'líneas' : 'tras implementar'} />
          <StatTile label="Tests" value={implementation ? `${passed} ✓` : '—'} tone={failed ? 'warn' : undefined} hint={failed ? `${failed} fallando` : implementation ? 'en verde' : 'tras implementar'} />
        </div>

        <h2>
          Tareas <span className="muted small">orden de dependencias</span>
        </h2>
        {layers.map((layer, i) => (
          <div key={i} className="layer">
            <div className="layer-head">{i === 0 ? 'Nivel 1 · sin dependencias' : `Nivel ${i + 1}`}</div>
            <div className="layer-tasks">
              {layer.map((t) => (
                <TaskCard key={t.id} task={t} status={statusOf(t.id)} />
              ))}
            </div>
          </div>
        ))}
        {blocked.length > 0 && (
          <div className="layer">
            <div className="layer-head tone-err">✕ Bloqueadas (ciclo o dependencia inexistente)</div>
            <div className="layer-tasks">
              {blocked.map((t) => (
                <TaskCard key={t.id} task={t} status={statusOf(t.id)} />
              ))}
            </div>
          </div>
        )}
      </section>

      <aside className="split-side">
        <section className="card">
          <h2>Requisitos {requirements && <span className="muted small">{coverage.length}</span>}</h2>
          {!requirements ? (
            <p className="muted small">{requirements === null ? 'Sin requisitos en este run.' : 'Cargando…'}</p>
          ) : (
            <ul className="coverage">
              {coverage.map((c) => (
                <li key={c.id}>
                  <span className="grow small">
                    <strong>{c.id}</strong> · {c.title}
                  </span>
                  {c.tasks.length ? (
                    <span className="small tone-ok">✓ {c.tasks.map((t) => `T${t}`).join(' ')}</span>
                  ) : (
                    <span className="small tone-warn">⚠ sin tarea</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}

function TaskCard({ task, status }: { task: Task; status: TaskStatus }) {
  const s = STATUS[status];
  return (
    <article className={`card task task-${status}`}>
      <div className="row">
        <span className={`tone-${s.tone}`} aria-label={s.text}>
          {s.icon}
        </span>
        <h3 className="grow">
          {task.id} · {task.title}
        </h3>
      </div>
      <div className="chips">
        {task.requirements.map((r) => (
          <span key={r} className="chip">
            {r}
          </span>
        ))}
        {task.components.map((c) => (
          <span key={c} className="chip chip-outline">
            {c}
          </span>
        ))}
      </div>
      {task.dependsOn.length > 0 && <div className="muted xsmall">depende de {task.dependsOn.map((d) => `T${d}`).join(', ')}</div>}
      {task.acceptance.length > 0 && (
        <details>
          <summary className="small muted">Aceptación ({task.acceptance.length})</summary>
          <ul className="small">
            {task.acceptance.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}
