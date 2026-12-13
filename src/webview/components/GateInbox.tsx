import type { RunSummary } from '../../shared/protocol';
import { navigate, runPath } from '../router';
import { Card, StatusDot } from './ui';

const GATE_LABEL: Record<string, string> = {
  human: 'Aprobar',
  eval: 'Revisar eval',
  'agent-review': 'Revisar revisión del agente',
};

/** Every run whose current phase waits on a gate; fed by `pendingGate`, never by screen logic. */
export function GateInbox({ runs }: { runs: RunSummary[] }) {
  const waiting = runs.filter((r) => r.pendingGate);
  return (
    <Card title="Esperan tu decisión" aside="puertas de control (gates)">
      {waiting.length === 0 ? (
        <p className="muted">Nada pendiente.</p>
      ) : (
        <ul className="inbox">
          {waiting.map((r) => (
            <li key={`${r.repo.id}/${r.runId}`} className="inbox-item">
              <StatusDot tone="warn" />
              <div className="grow">
                <div className="strong">
                  {GATE_LABEL[r.pendingGate!.type] ?? 'Revisar'} {r.currentPhase.name.toLowerCase()}
                </div>
                <div className="muted small">
                  {[r.repo.name, r.title, r.workflow.name, r.currentPhase.name, r.pendingGate!.reason].filter(Boolean).join(' · ')}
                </div>
              </div>
              <button type="button" className="subtle" onClick={() => navigate(runPath({ repoId: r.repo.id, runId: r.runId }))}>
                Revisar
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
