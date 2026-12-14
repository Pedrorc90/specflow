import type { RunState } from '../core/index.js';
import type { RunStats } from '../shared/protocol.js';

export interface DigestDeviations {
  deviations: { designUpdated: boolean }[];
}

/**
 * What the Factory KPIs need from one run. Deviations come from the digest once there is one
 * (it knows which ones reached the design); before that, from what the tasks reported.
 */
export function runStats(state: RunState, digest?: DigestDeviations): RunStats {
  const tasks = Object.values(state.phases).flatMap((p) => Object.values(p.tasks ?? {}));
  const done = tasks.filter((t) => t.status === 'done' && !t.fixup);
  const reported = tasks.filter((t) => t.status !== 'discarded').reduce((n, t) => n + (t.report?.deviations.length ?? 0), 0);
  const finishedAt = Math.max(0, ...Object.values(state.phases).map((p) => (p.gate ? Date.parse(p.gate.at) : 0)));
  return {
    tasksDone: done.length,
    tasksFirstTry: done.filter((t) => t.attempts === 1).length,
    openDeviations: digest ? digest.deviations.filter((d) => !d.designUpdated).length : reported,
    durationMs: state.status === 'done' && finishedAt > 0 ? finishedAt - Date.parse(state.createdAt) : undefined,
  };
}
