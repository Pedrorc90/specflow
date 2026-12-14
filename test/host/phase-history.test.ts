import { describe, expect, it } from 'vitest';
import type { RunEvent } from '../../src/core/index.js';
import { phaseHistory } from '../../src/host/phase-history.js';

let clock = 0;
const ev = (type: string, phase: string, extra: Record<string, unknown> = {}): RunEvent => ({
  at: new Date(Date.UTC(2026, 11, 14, 0, 0, clock++)).toISOString(),
  type,
  phase,
  ...extra,
});

describe('phaseHistory', () => {
  it('counts executions approved first time, corrected ones and their average cost', () => {
    const clean = [ev('phase.started', 'design'), ev('agent.cost', 'design', { costEur: 0.2 }), ev('phase.passed', 'design')];
    const changed = [
      ev('phase.started', 'design'),
      ev('agent.cost', 'design', { costEur: 0.3 }),
      ev('gate.resolved', 'design', { result: 'changes_requested' }),
      ev('phase.started', 'design'),
      ev('agent.cost', 'design', { costEur: 0.1 }),
      ev('phase.passed', 'design'),
    ];
    const retried = [ev('phase.started', 'fix'), ev('phase.retry', 'fix'), ev('phase.started', 'fix'), ev('phase.passed', 'fix')];
    const unfinished = [ev('phase.started', 'design'), ev('agent.cost', 'design', { costEur: 5 })];

    expect(phaseHistory([clean, changed, retried, unfinished])).toEqual({
      design: { executions: 2, approved: 1, corrected: 1, avgCostEur: expect.closeTo(0.3) },
      fix: { executions: 1, approved: 0, corrected: 1, avgCostEur: undefined },
    });
  });

  it('treats a phase reached again after passing as a new execution and keeps the latest ones', () => {
    const events = Array.from({ length: 12 }, (_, i) => [ev('phase.started', 'tasks'), ...(i < 3 ? [ev('task.changes_requested', 'tasks')] : []), ev('phase.passed', 'tasks')]).flat();
    expect(phaseHistory([events])).toEqual({ tasks: { executions: 10, approved: 9, corrected: 1, avgCostEur: undefined } });
    expect(phaseHistory([events], 12).tasks).toMatchObject({ executions: 12, corrected: 3 });
  });
});
