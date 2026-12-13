import { useEffect, useState } from 'react';
import type { EditorAction, FileContent } from '../shared/protocol';
import { editorLink } from './editor-link';
import { call, onHostMessage } from './rpc';

interface Toast {
  id: number;
  level: 'info' | 'error';
  text: string;
}

interface Viewed {
  path: string;
  line?: number;
  content?: FileContent;
  error?: string;
}

const TOAST_MS = { info: 4000, error: 10_000 };
let nextToast = 1;

/**
 * The browser's editor: does what the server asks this client's editor for, with links to the user's editor
 * (or a read-only panel without a template), the clipboard and toasts. Only mounted in the web.
 */
export function WebEditor() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [viewed, setViewed] = useState<Viewed>();

  useEffect(() => {
    const dismiss = (id: number) => setToasts((ts) => ts.filter((t) => t.id !== id));
    const toast = (level: Toast['level'], text: string) => {
      const id = nextToast++;
      setToasts((ts) => [...ts, { id, level, text }]);
      setTimeout(() => dismiss(id), TOAST_MS[level]);
    };

    const openPath = async (path: string, line?: number) => {
      const { editorUrl } = await call('getConfig');
      const link = editorLink(editorUrl, path, line);
      if (link) {
        window.location.assign(link); // handed to the system: the page stays
        return;
      }
      setViewed({ path, line });
      call('readFile', { path }).then(
        (content) => setViewed((v) => (v?.path === path ? { ...v, content } : v)),
        (e: Error) => setViewed((v) => (v?.path === path ? { ...v, error: e.message } : v)),
      );
    };

    const run = async (a: EditorAction): Promise<void> => {
      switch (a.action) {
        case 'openFile':
          return openPath(a.path, a.line);
        case 'openArtifact':
        case 'openContext':
          return openPath(a.path);
        case 'copyToClipboard':
          await navigator.clipboard.writeText(a.text);
          return toast('info', 'Copiado al portapapeles.');
        case 'notify':
          return toast(a.level, a.text);
      }
    };
    return onHostMessage((m) => {
      if (m.kind === 'editor') run(m).catch((e: Error) => toast('error', e.message));
    });
  }, []);

  return (
    <>
      {viewed && <FilePanel key={viewed.path} viewed={viewed} onClose={() => setViewed(undefined)} />}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.level === 'error' ? 'notice-err' : ''}`}>
            <span className="grow">
              {t.level === 'error' ? '✕' : '✓'} {t.text}
            </span>
            <button type="button" className="link" aria-label="Cerrar aviso" onClick={() => setToasts((ts) => ts.filter((x) => x.id !== t.id))}>
              ✕
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

function FilePanel({ viewed, onClose }: { viewed: Viewed; onClose: () => void }) {
  const { path, line, content, error } = viewed;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => {
    if (content && line) document.getElementById(`file-line-${line}`)?.scrollIntoView({ block: 'center' });
  }, [content, line]);

  return (
    <aside className="file-panel" role="dialog" aria-label={path}>
      <header className="row">
        <span className="grow mono small file-path">{path}</span>
        <span className="chip">solo lectura</span>
        <button type="button" className="secondary small-btn" autoFocus onClick={onClose}>
          Cerrar
        </button>
      </header>
      {error && <p role="alert">⚠ {error}</p>}
      {!content && !error && <p className="muted">Cargando…</p>}
      {content && (
        <pre className="file-text">
          {content.text.split('\n').map((l, i) => (
            <div key={i} id={`file-line-${i + 1}`} className={i + 1 === line ? 'file-line-current' : undefined}>
              <span className="file-no">{i + 1}</span>
              {l}
            </div>
          ))}
          {content.truncated && <p className="tone-warn">⚠ Fichero demasiado grande: solo se muestra el principio.</p>}
        </pre>
      )}
    </aside>
  );
}
