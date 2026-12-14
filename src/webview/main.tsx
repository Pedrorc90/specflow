import { WorkflowView } from './screens/WorkflowView';
import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { RunSummary } from '../shared/protocol';
import { call, isWeb, missingToken, onHostMessage, onOnline, signalReady } from './rpc'; // first: takes the token out of the URL
import { WebEditor } from './editor';
import { navigate, useRoute } from './router';
import { Factory } from './screens/Factory';
import { NewRun } from './screens/NewRun';
import { ContextView } from './views/ContextView';
import { RunView } from './screens/RunView';
import './theme.css';

/** Loads the runs of every repo and reloads them whenever the host reports a change. */
function useRuns(): { runs: RunSummary[] | undefined; error?: string } {
  const [runs, setRuns] = useState<RunSummary[]>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => call('listRuns', {}).then((r) => (setRuns(r), setError(undefined)), (e: Error) => setError(e.message)), []);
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

  if (route.name === 'run') return <RunView key={`${route.repoId}/${route.runId}`} repoId={route.repoId} runId={route.runId} phaseId={route.phaseId} />;
  if (route.name === 'context') return <ContextView key={route.repoId} repoId={route.repoId} />;
  if (route.name === 'workflow') return <WorkflowView key={`${route.repoId}/${route.workflowId}`} repoId={route.repoId} workflowId={route.workflowId} />;
  if (route.name === 'newRun') return <NewRun repoId={route.repoId} workflowId={route.workflowId} />;
  if (route.name === 'notFound') return <div className="page">Not found: {route.path}</div>;

  if (runs) return <Factory runs={runs} repoId={route.repoId} />;
  if (error) return <div className="page" role="alert">⚠ {error}</div>;
  return <div className="page muted">Cargando…</div>;
}

/** Browser only: the server went away. Coming back with another token needs `telar open`. */
function OfflineBanner() {
  const [online, setOnline] = useState(true);
  useEffect(() => onOnline(setOnline), []);
  if (online) return null;
  return (
    <div className="offline" role="alert">
      ⚠ Sin conexión con Telar. Si lo has parado o reiniciado, ejecuta <code>telar open</code>.
    </div>
  );
}

function Web() {
  if (missingToken) {
    return (
      <div className="page">
        <h1>Telar</h1>
        <p>
          Esta pestaña no tiene acceso. Ábrela desde la terminal con <code>telar open</code>.
        </p>
      </div>
    );
  }
  return (
    <>
      <OfflineBanner />
      <App />
      <WebEditor />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode>{isWeb ? <Web /> : <App />}</StrictMode>);
