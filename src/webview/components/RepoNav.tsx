import { useState } from 'react';
import type { RepoSummary, RunSummary } from '../../shared/protocol';
import { factoryPath, navigate } from '../router';
import { call } from '../rpc';

/** Sidebar selector: every repo or one; also registers and forgets repos. `runs` are the runs of all of them. */
export function RepoNav({ repos, runs, selected }: { repos: RepoSummary[]; runs: RunSummary[]; selected?: string }) {
  const [removing, setRemoving] = useState<string>();
  const [error, setError] = useState<string>();
  const waiting = (repoId?: string) => runs.filter((r) => r.pendingGate && (!repoId || r.repo.id === repoId)).length;

  const remove = (repoId: string) => {
    setRemoving(undefined);
    call('removeRepo', { repoId }).then(
      () => {
        setError(undefined);
        if (selected === repoId) navigate(factoryPath());
      },
      (e: Error) => setError(e.message),
    );
  };

  return (
    <section className="repo-nav" aria-label="Repos">
      <h2 className="nav-title">Repos</h2>
      <NavItem active={!selected} waiting={waiting()} onClick={() => navigate(factoryPath())}>
        Todos
      </NavItem>
      {repos.map((r) => (
        <div key={r.id} className="repo-item">
          <NavItem active={selected === r.id} waiting={waiting(r.id)} title={r.available ? r.path : `${r.path} (la carpeta no existe)`} onClick={() => navigate(factoryPath(r.id))}>
            {r.available ? '' : '⚠ '}
            {r.name}
          </NavItem>
          {removing === r.id ? (
            <button type="button" className="danger small-btn" title="Deja de mostrarlo en Telar. No borra nada del disco." onClick={() => remove(r.id)} onBlur={() => setRemoving(undefined)} autoFocus>
              ¿Quitar?
            </button>
          ) : (
            <button type="button" className="link repo-remove" aria-label={`Quitar ${r.name}`} title="Quitar de Telar" onClick={() => setRemoving(r.id)}>
              ✕
            </button>
          )}
        </div>
      ))}
      {error && (
        <p role="alert" className="tone-err xsmall">
          ✕ {error}
        </p>
      )}
      <AddRepo onAdded={(id) => navigate(factoryPath(id))} />
    </section>
  );
}

function NavItem({ active, waiting, title, onClick, children }: { active: boolean; waiting: number; title?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className={`nav-item grow ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} title={title} onClick={onClick}>
      <span>{children}</span>
      {waiting > 0 && (
        <span className="tone-warn" title="gates pendientes">
          ⏸ {waiting}
        </span>
      )}
    </button>
  );
}

function AddRepo({ onAdded }: { onAdded: (repoId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState('');
  const [error, setError] = useState<string>();

  if (!open) {
    return (
      <button type="button" className="nav-item muted" onClick={() => setOpen(true)}>
        + Añadir repo
      </button>
    );
  }
  const close = () => {
    setOpen(false);
    setPath('');
    setError(undefined);
  };
  return (
    <form
      className="add-repo"
      onSubmit={(e) => {
        e.preventDefault();
        // Windows' «copy as path» adds quotes.
        call('addRepo', { path: path.trim().replace(/^"(.*)"$/, '$1') }).then(
          (r) => {
            close();
            onAdded(r.id);
          },
          (e: Error) => setError(e.message),
        );
      }}
    >
      <label htmlFor="repo-path" className="xsmall muted">
        Ruta de la raíz del repo
      </label>
      <input id="repo-path" autoFocus value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} />
      {error && (
        <p role="alert" className="tone-err xsmall">
          ✕ {error}
        </p>
      )}
      <div className="row">
        <button type="submit" className="primary small-btn" disabled={!path.trim()}>
          Añadir
        </button>
        <button type="button" className="secondary small-btn" onClick={close}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
