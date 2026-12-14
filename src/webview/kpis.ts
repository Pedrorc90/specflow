import type { RunSummary } from '../shared/protocol';

export interface FactoryKpis {
  tasksDone: number;
  tasksFirstTry: number;
  /** Rounded percentage; undefined with no accepted task. */
  firstTryPct?: number;
  featureRuns: number;
  featureAvgMs?: number;
  openDeviations: number;
}

/** Test runs use fake agents: they count for nothing but their pending gates. */
export const realRuns = (runs: RunSummary[]) => runs.filter((r) => !r.test);

/** The Factory's figures over the real runs on screen (all repos or the chosen one). */
export function factoryKpis(all: RunSummary[]): FactoryKpis {
  const runs = realRuns(all);
  const sum = (pick: (r: RunSummary) => number) => runs.reduce((n, r) => n + pick(r), 0);
  const tasksDone = sum((r) => r.stats?.tasksDone ?? 0);
  const tasksFirstTry = sum((r) => r.stats?.tasksFirstTry ?? 0);
  const features = runs.flatMap((r) => (r.workflow.id === 'feature' && r.stats?.durationMs !== undefined ? [r.stats.durationMs] : []));
  return {
    tasksDone,
    tasksFirstTry,
    firstTryPct: tasksDone ? Math.round((tasksFirstTry / tasksDone) * 100) : undefined,
    featureRuns: features.length,
    featureAvgMs: features.length ? features.reduce((a, b) => a + b, 0) / features.length : undefined,
    openDeviations: sum((r) => r.stats?.openDeviations ?? 0),
  };
}

/** «Usado 14 veces · 87 % aceptación» on a workflow card; acceptance only once a task was accepted. */
export function workflowUsage(runs: RunSummary[], workflowId: string): string | undefined {
  const own = realRuns(runs).filter((r) => r.workflow.id === workflowId);
  if (!own.length) return undefined;
  const { firstTryPct } = factoryKpis(own);
  const used = own.length === 1 ? 'Usado 1 vez' : `Usado ${own.length} veces`;
  return firstTryPct === undefined ? used : `${used} · ${firstTryPct} % aceptación`;
}

/** 2 h 40 m, 35 m, 1 d 3 h. */
export function formatDuration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${minutes % 60} m`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}
