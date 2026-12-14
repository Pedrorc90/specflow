import type { RunSummary } from '../../shared/protocol';
import { navigate, runPath } from '../router';
import { formatEur, phaseTone, runStatus } from './ui';

/** One bar per phase of the run's own workflow, so any workflow renders without code changes. */
export function PhaseBars({ run }: { run: RunSummary }) {
  return (
    <div className="phase-bars" role="img" aria-label={run.phases.map((p) => `${p.name}: ${p.status}`).join(', ')}>
      {run.phases.map((p) => (
        <span key={p.id} className={`phase-bar bg-${phaseTone(p.status)}`} title={p.name} />
      ))}
    </div>
  );
}

export function RunsTable({ runs }: { runs: RunSummary[] }) {
  return (
    <section className="card runs" id="runs">
      <div className="runs-row runs-head" role="row">
        <span>RUN</span>
        <span>WORKFLOW</span>
        <span>FASES</span>
        <span>ESTADO</span>
        <span>COSTE</span>
      </div>
      {runs.length === 0 && <p className="muted">Todavía no hay runs. Crea uno con «+ Nuevo run».</p>}
      {runs.map((r) => {
        const status = runStatus(r);
        const closed = r.status === 'done' || r.status === 'cancelled';
        return (
          <button
            key={`${r.repo.id}/${r.runId}`}
            type="button"
            className={`runs-row ${closed ? 'closed' : ''}`}
            onClick={() => navigate(runPath({ repoId: r.repo.id, runId: r.runId }))}
          >
            <span>
              <span className="strong">{r.title}</span>
              {r.test && <span className="chip chip-outline xsmall test-chip">prueba</span>}
              <span className="muted xsmall run-repo">{r.repo.name}</span>
            </span>
            <span className="small">{r.workflow.name}</span>
            <PhaseBars run={r} />
            <span className={`small tone-${status.tone}`}>{status.text}</span>
            <span className="small">{formatEur(r.costEur)}</span>
          </button>
        );
      })}
    </section>
  );
}
