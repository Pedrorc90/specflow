import { useEffect, useState } from 'react';

/** Minimal hash router: `#/runs/:id` → { path, params }. */
export type Route = { name: 'factory' } | { name: 'context' } | { name: 'run'; runId: string; phaseId?: string } | { name: 'notFound'; path: string };

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '') || '/';
  if (path === '/') return { name: 'factory' };
  if (path === '/context') return { name: 'context' };
  const run = /^\/runs\/([^/]+)(?:\/([^/]+))?$/.exec(path);
  if (run) return { name: 'run', runId: decodeURIComponent(run[1]!), phaseId: run[2] ? decodeURIComponent(run[2]) : undefined };
  return { name: 'notFound', path };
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
