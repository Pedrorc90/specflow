/** Paths of the UI, for whoever navigates it: the UI itself and the extension. */

export interface RunRef {
  repoId: string;
  runId: string;
}

const enc = encodeURIComponent;

/** URL that opens the web UI at `route`. The fragment (token included) never leaves the browser. */
export function openUrl(server: { port: number; token: string }, route = '/'): string {
  const fragment = new URLSearchParams({ token: server.token, ...(route === '/' ? {} : { route }) });
  return `http://127.0.0.1:${server.port}/#${fragment}`;
}

export const factoryPath = (repoId?: string) => (repoId ? `/repos/${enc(repoId)}` : '/');
export const contextPath = (repoId: string) => `/repos/${enc(repoId)}/context`;
export const workflowPath = (repoId: string, workflowId: string) => `/repos/${enc(repoId)}/workflows/${enc(workflowId)}`;
export const runPath = ({ repoId, runId }: RunRef, phaseId?: string) => `/repos/${enc(repoId)}/runs/${enc(runId)}${phaseId ? `/${enc(phaseId)}` : ''}`;
export function newRunPath(preset: { repoId?: string; workflowId?: string } = {}): string {
  const query = new URLSearchParams();
  if (preset.repoId) query.set('repo', preset.repoId);
  if (preset.workflowId) query.set('workflow', preset.workflowId);
  return `/new${query.size ? `?${query}` : ''}`;
}
