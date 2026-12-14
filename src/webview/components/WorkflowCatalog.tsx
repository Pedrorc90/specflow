import type { RunSummary, WorkflowSummary } from '../../shared/protocol';
import { workflowUsage } from '../kpis';
import { navigate, workflowPath } from '../router';

export type CatalogWorkflow = WorkflowSummary & { repoId: string };

/** Bundled + project workflows; clicking one opens it. */
export function WorkflowCatalog({ workflows, runs }: { workflows: CatalogWorkflow[]; runs: RunSummary[] }) {
  return (
    <aside className="catalog">
      <h2>Workflows</h2>
      {workflows.map((w) => (
        <button key={w.id} type="button" className="card workflow-card" onClick={() => navigate(workflowPath(w.repoId, w.id))} title="Ver el workflow">
          <span className="row">
            <span className="strong grow">{w.name}</span>
            <span className="muted xsmall">{w.phases.length} fases</span>
          </span>
          <span className="muted small">{w.phases.map((p) => p.name).join(' → ')}</span>
          <span className="muted xsmall">
            {workflowUsage(runs, w.id) ?? `${w.id} v${w.version}`}
          </span>
        </button>
      ))}
    </aside>
  );
}
