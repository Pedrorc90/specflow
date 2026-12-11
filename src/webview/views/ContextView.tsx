import { useEffect, useState } from 'react';
import { Link } from '../link';
import { call } from '../rpc';

/** Project context files (`.specflow/context/*.md`): fed to the agent on every run; edited in the native editor. */
export function ContextView() {
  const [files, setFiles] = useState<string[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    call('listContext').then(setFiles, (e: Error) => setError(e.message));
  }, []);

  return (
    <div className="page">
      <Link to="/">← Inicio</Link>
      <h1>Contexto</h1>
      <p className="muted small">
        Ficheros de <span className="mono">.specflow/context/</span> que recibe el agente en cada run. Se abren en el editor de VS Code.
      </p>
      {error && <p role="alert">⚠ {error}</p>}
      {!files && !error && <p className="muted">Cargando…</p>}
      {files?.length === 0 && <p className="muted small">Aún no hay ficheros. Los crea «Aprendido → contexto» del Digest.</p>}
      {files && files.length > 0 && (
        <ul className="card gaps">
          {files.map((f) => (
            <li key={f} className="row">
              <span className="grow mono small">{f}</span>
              <button type="button" className="secondary small-btn" onClick={() => void call('openContext', { file: f })}>
                Abrir
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
