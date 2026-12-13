import { describe, expect, it } from 'vitest';
import { openUrl } from '../../src/shared/routes';
import { newRunErrors } from '../../src/shared/new-run';
import { editorLink } from '../../src/webview/editor-link';
import { newRunPath, parseRoute, runPath } from '../../src/webview/router';
import { parseOpenFragment } from '../../src/webview/session';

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
