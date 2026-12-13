/** Paths of the UI, for whoever navigates it: the UI itself and the extension. */

export interface RunRef {
  repoId: string;
  runId: string;
}

const enc = encodeURIComponent;

export const factoryPath = (repoId?: string) => (repoId ? `/repos/${enc(repoId)}` : '/');
export const contextPath = (repoId: string) => `/repos/${enc(repoId)}/context`;
export const runPath = ({ repoId, runId }: RunRef, phaseId?: string) => `/repos/${enc(repoId)}/runs/${enc(runId)}${phaseId ? `/${enc(phaseId)}` : ''}`;
export function newRunPath(preset: { repoId?: string; workflowId?: string } = {}): string {
  const query = new URLSearchParams();
  if (preset.repoId) query.set('repo', preset.repoId);
  if (preset.workflowId) query.set('workflow', preset.workflowId);
  return `/new${query.size ? `?${query}` : ''}`;
}
