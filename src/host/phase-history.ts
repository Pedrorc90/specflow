import type { RunEvent } from '../core/index.js';
import type { PhaseHistory } from '../shared/protocol.js';

interface Execution {
  at: string;
  corrected: boolean;
  costEur: number;
  costKnown: boolean;
}

/** Anything that sent the phase back to work before it passed. */
const REWORK = new Set(['task.changes_requested', 'phase.retry', 'phase.goto']);

/**
 * How the last `limit` executions of each phase went, over the events of several runs.
 * An execution goes from the phase starting to it passing; one that needed rework counts as corrected.
 * Cost is known only for runs recorded since `agent.cost` exists.
 */
export function phaseHistory(runs: RunEvent[][], limit = 10): Record<string, PhaseHistory> {
  const byPhase = new Map<string, Execution[]>();
  for (const events of runs) {
    const open = new Map<string, Execution>();
    for (const e of events) {
      if (!e.phase) continue;
      const current = open.get(e.phase);
      if (e.type === 'phase.started' && !current) open.set(e.phase, { at: e.at, corrected: false, costEur: 0, costKnown: false });
      else if (!current) continue;
      else if (REWORK.has(e.type) || (e.type === 'gate.resolved' && e.result === 'changes_requested')) current.corrected = true;
      else if (e.type === 'agent.cost' && typeof e.costEur === 'number') {
        current.costEur += e.costEur;
        current.costKnown = true;
      } else if (e.type === 'phase.passed') {
        byPhase.set(e.phase, [...(byPhase.get(e.phase) ?? []), { ...current, at: e.at }]);
        open.delete(e.phase);
      }
    }
  }
  return Object.fromEntries(
    [...byPhase].map(([phase, all]) => {
      const last = all.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
      const costed = last.filter((x) => x.costKnown);
      const corrected = last.filter((x) => x.corrected).length;
      return [
        phase,
        {
          executions: last.length,
          approved: last.length - corrected,
          corrected,
          avgCostEur: costed.length ? costed.reduce((n, x) => n + x.costEur, 0) / costed.length : undefined,
        },
      ];
    }),
  );
}
