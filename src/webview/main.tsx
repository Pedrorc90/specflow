import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { RunSummary } from '../shared/protocol';
import { call, onHostMessage, signalReady } from './rpc';
import { Link } from './link';
import { navigate, useRoute } from './router';
import './theme.css';

/** Loads runs and reloads them whenever the host reports a change. */
function useRuns(): { runs: RunSummary[] | undefined; error?: string } {
  const [runs, setRuns] = useState<RunSummary[]>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => call('listRuns').then(setRuns, (e: Error) => setError(e.message)), []);
  useEffect(() => {
    void load();
    return onHostMessage((m) => {
      if (m.kind === 'event' && m.type === 'runsChanged') void load();
    });
  }, [load]);
  return { runs, error };
}

function App() {
  const route = useRoute();
  const { runs, error } = useRuns();

  useEffect(() => {
    const off = onHostMessage((m) => {
      if (m.kind === 'navigate') navigate(m.route);
    });
    signalReady();
    return off;
  }, []);

  if (error) return <div className="page" role="alert">⚠ {error}</div>;
  if (route.name === 'run') {
    const run = runs?.find((r) => r.runId === route.runId);
    return (
      <div className="page">
        <Link to="/">← Factory</Link>
        <h1>{run?.title ?? route.runId}</h1>
        <p className="muted">{run ? `${run.workflow.name} · ${run.currentPhase.name} · ${run.status}` : 'Loading…'}</p>
      </div>
    );
  }
  if (route.name === 'notFound') return <div className="page">Not found: {route.path}</div>;

  return (
    <div className="page">
      <div className="row">
        <h1>Specflow Factory</h1>
        <span className="spacer" />
        <button onClick={() => void call('newRun', {})}>+ Nuevo run</button>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        {!runs ? (
          <span className="muted">Loading…</span>
        ) : runs.length === 0 ? (
          <span className="muted">No runs yet.</span>
        ) : (
          <ul>
            {runs.map((r) => (
              <li key={r.runId}>
                <Link to={`/runs/${encodeURIComponent(r.runId)}`}>{r.title}</Link> <span className="muted">· {r.workflow.name} · {r.currentPhase.name} · {r.status}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
