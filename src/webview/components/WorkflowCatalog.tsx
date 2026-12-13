import type { WorkflowSummary } from '../../shared/protocol';
import { navigate, newRunPath } from '../router';

/** Bundled + project workflows; clicking one opens the new run form with it. */
export function WorkflowCatalog({ workflows, repoId }: { workflows: WorkflowSummary[]; repoId?: string }) {
  return (
    <aside className="catalog">
      <h2>Workflows</h2>
      {workflows.map((w) => (
        <button key={w.id} type="button" className="card workflow-card" onClick={() => navigate(newRunPath({ repoId, workflowId: w.id }))} title="Nuevo run con este workflow">
          <span className="row">
            <span className="strong grow">{w.name}</span>
            <span className="muted xsmall">{w.phases.length} fases</span>
          </span>
          <span className="muted small">{w.phases.map((p) => p.name).join(' → ')}</span>
          <span className="muted xsmall">
            {w.id} v{w.version}
          </span>
        </button>
      ))}
    </aside>
  );
}
