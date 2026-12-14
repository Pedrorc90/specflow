import { describe, expect, it } from 'vitest';
import { openUrl } from '../../src/shared/routes';
import { newRunErrors } from '../../src/shared/new-run';
import { editorLink } from '../../src/webview/editor-link';
import { factoryKpis, formatDuration, workflowUsage } from '../../src/webview/kpis';
import type { RunStats, RunSummary } from '../../src/shared/protocol';
import { newRunPath, parseRoute, runPath } from '../../src/webview/router';
import { parseOpenFragment } from '../../src/webview/session';
import { gateDescription, gateLabel, historyText } from '../../src/webview/workflow-text';
import { workflowPath } from '../../src/shared/routes';

describe('newRunErrors (new run form)', () => {
  const text = 'Entrar con la cuenta de Google';

  it('accepts exactly the inputs of the workflow and a description', () => {
    expect(newRunErrors(['slug'], { slug: 'login' }, text)).toEqual({});
    expect(newRunErrors([], {}, text)).toEqual({});
  });

  it('points at each wrong field', () => {
    expect(Object.keys(newRunErrors(['slug', 'ticket'], { slug: '  ' }, 'corta'))).toEqual(['slug', 'ticket', 'description']);
    expect(newRunErrors(['slug'], { slug: 'x', otro: 'y' }, text)).toEqual({ otro: expect.stringContaining('admite: slug') });
  });
});

describe('editorLink', () => {
  it('builds VS Code and IntelliJ links for Windows and POSIX paths', () => {
    expect(editorLink('vscode://file/{path}:{line}', 'E:\\dev\\mi repo\\a#1.ts', 7)).toBe('vscode://file/E:/dev/mi%20repo/a%231.ts:7');
    expect(editorLink('vscode://file/{path}:{line}', '/home/p/a.ts')).toBe('vscode://file/home/p/a.ts:1');
    expect(editorLink('idea://open?file={path}&line={line}', '/home/p/a&b.ts', 3)).toBe('idea://open?file=/home/p/a%26b.ts&line=3');
  });

  it('has no link without a template', () => {
    expect(editorLink('', 'a.ts')).toBeUndefined();
    expect(editorLink(undefined, 'a.ts')).toBeUndefined();
  });
});

describe('routes', () => {
  it('round-trips a run and the new run form', () => {
    const run = { repoId: 'mi repo', runId: '2026-12-13-a' };
    expect(parseRoute(`#${runPath(run)}`)).toEqual({ name: 'run', ...run, phaseId: undefined });
    expect(parseRoute(`#${runPath(run, 'design')}`)).toEqual({ name: 'run', ...run, phaseId: 'design' });
    expect(parseRoute(`#${newRunPath({ repoId: 'a&b', workflowId: 'feature' })}`)).toEqual({ name: 'newRun', repoId: 'a&b', workflowId: 'feature' });
  });

  it('knows the factory of one repo or all, and rejects the rest', () => {
    expect(parseRoute('')).toEqual({ name: 'factory' });
    expect(parseRoute('#/repos/a')).toEqual({ name: 'factory', repoId: 'a' });
    expect(parseRoute('#/repos/a/context')).toEqual({ name: 'context', repoId: 'a' });
    for (const bad of ['#/runs/x', '#/repos', '#/repos/a/runs', '#/repos/a/nope', '#/repos/%']) expect(parseRoute(bad).name).toBe('notFound');
  });
});

describe('parseOpenFragment', () => {
  it('splits what `telar open` leaves in the URL', () => {
    expect(parseOpenFragment('#token=abc')).toEqual({ token: 'abc', route: '/' });
    expect(parseOpenFragment(new URL(openUrl({ port: 1, token: 'abc' }, newRunPath({ repoId: 'a&b' }))).hash)).toEqual({ token: 'abc', route: '/new?repo=a%26b' });
    expect(parseOpenFragment('#/repos/a')).toBeUndefined();
  });
});

describe('factory KPIs', () => {
  const run = (workflowId: string, stats?: Partial<RunStats>): RunSummary => ({
    repo: { id: 'a', name: 'a' },
    runId: 'r',
    title: 'r',
    workflow: { id: workflowId, name: workflowId, version: 1 },
    status: 'done',
    currentPhase: { id: 'digest', name: 'Digest' },
    phases: [],
    costEur: 0,
    updatedAt: '2026-12-14T10:00:00.000Z',
    stats: stats && { tasksDone: 0, tasksFirstTry: 0, openDeviations: 0, ...stats },
  });

  it('adds up the runs on screen and averages only finished features', () => {
    const k = factoryKpis([
      run('feature', { tasksDone: 4, tasksFirstTry: 3, openDeviations: 2, durationMs: 60 * 60_000 }),
      run('feature', { tasksDone: 3, tasksFirstTry: 3, durationMs: 3 * 60 * 60_000 }),
      run('feature', { tasksDone: 1, tasksFirstTry: 0, openDeviations: 1 }),
      run('bugfix', { durationMs: 1 }),
      run('feature'),
    ]);
    expect(k).toEqual({ tasksDone: 8, tasksFirstTry: 6, firstTryPct: 75, featureRuns: 2, featureAvgMs: 2 * 60 * 60_000, openDeviations: 3 });
  });

  it('leaves test runs out of the figures and of workflow usage', () => {
    const trial = { ...run('feature', { tasksDone: 5, tasksFirstTry: 0, openDeviations: 3, durationMs: 1 }), test: true };
    const real = run('feature', { tasksDone: 1, tasksFirstTry: 1 });
    expect(factoryKpis([trial, real])).toEqual(factoryKpis([real]));
    expect(workflowUsage([trial], 'feature')).toBeUndefined();
  });

  it('has no percentage or average without data', () => {
    expect(factoryKpis([])).toEqual({ tasksDone: 0, tasksFirstTry: 0, featureRuns: 0, openDeviations: 0 });
  });

  it('describes how a workflow is used', () => {
    const runs = [run('feature', { tasksDone: 2, tasksFirstTry: 1 }), run('feature'), run('bugfix')];
    expect(workflowUsage(runs, 'feature')).toBe('Usado 2 veces · 50 % aceptación');
    expect(workflowUsage(runs, 'bugfix')).toBe('Usado 1 vez');
    expect(workflowUsage(runs, 'refactor')).toBeUndefined();
  });

  it('formats durations', () => {
    expect(formatDuration(20_000)).toBe('1 m');
    expect(formatDuration(35 * 60_000)).toBe('35 m');
    expect(formatDuration(160 * 60_000)).toBe('2 h 40 m');
    expect(formatDuration(27 * 60 * 60_000)).toBe('1 d 3 h');
  });
});

describe('workflow view', () => {
  it('routes to a workflow of a repo', () => {
    expect(parseRoute(`#${workflowPath('a b', 'bugfix')}`)).toEqual({ name: 'workflow', repoId: 'a b', workflowId: 'bugfix' });
    expect(parseRoute('#/repos/a/workflows/bugfix/x').name).toBe('notFound');
  });

  it('describes gates', () => {
    expect(gateLabel({ type: 'command', command: 'npm test', expect_fail: true })).toBe('gate: el test falla');
    expect(gateLabel({ type: 'none' })).toBe('sin gate');
    expect(gateDescription({ type: 'human', auto_if: 'confidence >= 0.9' })).toBe('Aprobación humana · se salta si confidence >= 0.9');
    expect(gateDescription({ type: 'command', command: 'npm test' })).toBe('Debe pasar: npm test');
  });

  it('summarises the history of a phase', () => {
    expect(historyText(undefined)).toBe('Aún no se ha ejecutado en este repo.');
    expect(historyText({ executions: 1, approved: 1, corrected: 0 })).toBe('1 aprobada · 0 corregidas');
    expect(historyText({ executions: 10, approved: 8, corrected: 2, avgCostEur: 0.2 })).toMatch(/^8 aprobadas · 2 corregidas · 0,20\s€ media$/);
  });
});
