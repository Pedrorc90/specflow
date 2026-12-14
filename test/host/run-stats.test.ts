import { describe, expect, it } from 'vitest';
import type { RunState, TaskState } from '../../src/core/index.js';
import { runStats } from '../../src/host/run-stats.js';

const deviation = { file: 'src/a.ts', description: 'd', reason: 'r' };
const report = (deviations: number): TaskState['report'] => ({
  status: 'done',
  summary: '',
  acceptanceMet: 1,
  acceptanceTotal: 1,
  tests: { passed: 1, failed: 0 },
  deviations: Array(deviations).fill(deviation),
});

const state = (patch: Partial<RunState>, tasks: Record<string, TaskState> = {}): RunState => ({
  runId: 'r',
  workflow: { id: 'feature', version: 1 },
  title: 'r',
  input: {},
  createdAt: '2026-12-14T10:00:00.000Z',
  updatedAt: '2026-12-14T10:00:00.000Z',
  status: 'running',
  currentPhase: 'implement',
  phases: {
    design: { status: 'passed', attempts: 1, gate: { result: 'pass', by: 'human', at: '2026-12-14T11:00:00.000Z' } },
    implement: { status: 'running', attempts: 1, tasks },
  },
  usage: { tokensIn: 0, tokensOut: 0, costEur: 0 },
  ...patch,
});

describe('runStats', () => {
  it('counts accepted tasks and those accepted first time, without engine fix-ups', () => {
    const s = runStats(
      state({}, {
        1: { status: 'done', attempts: 1, report: report(0) },
        2: { status: 'done', attempts: 3, report: report(0) },
        3: { status: 'review', attempts: 1, report: report(0) },
        1001: { status: 'done', attempts: 1, fixup: { title: 'fix', acceptance: [] } },
      }),
    );
    expect(s).toMatchObject({ tasksDone: 2, tasksFirstTry: 1 });
  });

  it('takes deviations from the tasks until there is a digest, then the ones not in the design', () => {
    const tasks = { 1: { status: 'done' as const, attempts: 1, report: report(2) }, 2: { status: 'discarded' as const, attempts: 1, report: report(5) } };
    expect(runStats(state({}, tasks)).openDeviations).toBe(2);
    const digest = { deviations: [{ designUpdated: true }, { designUpdated: false }] };
    expect(runStats(state({}, tasks), digest).openDeviations).toBe(1);
  });

  it('measures a finished run from creation to its last gate', () => {
    expect(runStats(state({})).durationMs).toBeUndefined();
    expect(runStats(state({ status: 'done' })).durationMs).toBe(60 * 60_000);
    expect(runStats(state({ status: 'done', phases: {} })).durationMs).toBeUndefined();
  });
});
