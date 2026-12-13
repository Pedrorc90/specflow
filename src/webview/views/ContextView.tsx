import { useEffect, useState } from 'react';
import { Link } from '../link';
import { factoryPath } from '../router';
import { call } from '../rpc';

/** Project context files (`.telar/context/*.md`): fed to the agent on every run; edited in the user's editor. */
export function ContextView({ repoId }: { repoId: string }) {
  const [files, setFiles] = useState<string[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    call('listContext', { repoId }).then(setFiles, (e: Error) => setError(e.message));
  }, [repoId]);

  return (
    <div className="page">
      <Link to={factoryPath(repoId)}>← Inicio</Link>
      <h1>
        Contexto <span className="muted small">· {repoId}</span>
      </h1>
      <p className="muted small">
        Ficheros de <span className="mono">.telar/context/</span> que recibe el agente en cada run. Se editan en tu editor.
      </p>
      {error && <p role="alert">⚠ {error}</p>}
      {!files && !error && <p className="muted">Cargando…</p>}
      {files?.length === 0 && <p className="muted small">Aún no hay ficheros. Los crea «Aprendido → contexto» del Digest.</p>}
      {files && files.length > 0 && (
        <ul className="card gaps">
          {files.map((f) => (
            <li key={f} className="row">
              <span className="grow mono small">{f}</span>
              <button type="button" className="secondary small-btn" onClick={() => void call('openContext', { repoId, file: f })}>
                Abrir
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
