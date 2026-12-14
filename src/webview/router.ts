import { useEffect, useState } from 'react';
import type { RunRef } from '../shared/routes';

export { contextPath, factoryPath, newRunPath, runPath, workflowPath, type RunRef } from '../shared/routes';

/** Minimal hash router. The factory shows every repo unless the route names one. */
export type Route =
  | { name: 'factory'; repoId?: string }
  | { name: 'context'; repoId: string }
  | { name: 'workflow'; repoId: string; workflowId: string }
  | ({ name: 'run'; phaseId?: string } & RunRef)
  | { name: 'newRun'; repoId?: string; workflowId?: string }
  | { name: 'notFound'; path: string };

export function parseRoute(hash: string): Route {
  const full = hash.replace(/^#/, '') || '/';
  const [path = '/', query] = full.split('?');
  const notFound: Route = { name: 'notFound', path: full };
  if (path === '/') return { name: 'factory' };
  if (path === '/new') {
    const params = new URLSearchParams(query);
    return { name: 'newRun', repoId: params.get('repo') ?? undefined, workflowId: params.get('workflow') ?? undefined };
  }
  let parts: string[];
  try {
    parts = path.slice(1).split('/').map(decodeURIComponent);
  } catch {
    return notFound;
  }
  const [root, repoId, section, runId, phaseId, extra] = parts;
  if (root !== 'repos' || !repoId || extra !== undefined) return notFound;
  if (section === undefined) return { name: 'factory', repoId };
  if (section === 'context' && runId === undefined) return { name: 'context', repoId };
  if (section === 'runs' && runId) return { name: 'run', repoId, runId, phaseId };
  if (section === 'workflows' && runId && phaseId === undefined) return { name: 'workflow', repoId, workflowId: runId };
  return notFound;
}

// Note: VS Code's webview intercepts clicks on <a href="#…"> (treats them as scroll anchors),
// so in-app links must navigate programmatically — use <Link> from ./link.
export function navigate(path: string): void {
  window.location.hash = path;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
