import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTelar, FakeRuntime, migrateStateDir, migrationStatus, type RunState } from '../../src/core/index.js';
import { relocateWorktreePath } from '../../src/core/migration/state-dir.js';

const BUNDLED = fileURLToPath(new URL('../../workflows', import.meta.url));
const commands = { run: async () => ({ exitCode: 0, output: '' }) };

let repo: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const write = async (path: string, text: string) => {
  await mkdir(join(repo, path, '..'), { recursive: true });
  await writeFile(join(repo, path), text);
};
const read = (path: string) => readFile(join(repo, path), 'utf8');

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'telar-mig-'));
});
afterEach(async () => {
  await rm(repo, { recursive: true, force: true, maxRetries: 3 });
});

function initGit() {
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  git('config', 'core.autocrlf', 'false');
}

function commitAll() {
  git('add', '.');
  git('commit', '-q', '-m', 'init');
}

describe('migrateStateDir', () => {
  it('renames the folder in a project without git', async () => {
    await write('.specflow/context/a.md', 'hola');
    expect(migrationStatus(repo)).toBe('pending');
    expect(await migrateStateDir(repo)).toEqual({ staged: false });
    expect(await read('.telar/context/a.md')).toBe('hola');
    expect(migrationStatus(repo)).toBe('none');
  });

  it('uses git mv when the folder is versioned and keeps the old ignore rule', async () => {
    initGit();
    await write('.gitignore', 'dist/\n.specflow/worktrees/\n');
    await write('.specflow/context/a.md', 'hola');
    commitAll();
    await write('.specflow/runs/r/events.ndjson', ''); // untracked files move too
    expect(await migrateStateDir(repo)).toEqual({ staged: true });
    expect(git('status', '--porcelain')).toContain('R  .specflow/context/a.md -> .telar/context/a.md');
    expect(existsSync(join(repo, '.telar/runs/r/events.ndjson'))).toBe(true);
    expect(await read('.gitignore')).toBe('dist/\n.specflow/worktrees/\n.telar/worktrees/\n');
  });

  it('renames without staging when git ignores the folder, which stays ignored', async () => {
    initGit();
    await write('.gitignore', '.specflow/\n');
    commitAll();
    await write('.specflow/context/a.md', 'hola');
    expect(await migrateStateDir(repo)).toEqual({ staged: false });
    expect(git('status', '--porcelain')).toBe('M .gitignore');
  });

  it('touches nothing when both folders exist', async () => {
    await write('.specflow/context/a.md', 'old');
    await write('.telar/context/a.md', 'new');
    await write('.gitignore', '.specflow/worktrees/\n');
    expect(migrationStatus(repo)).toBe('conflict');
    await expect(migrateStateDir(repo)).rejects.toThrow(/no se ha tocado ninguna/);
    expect(await read('.specflow/context/a.md')).toBe('old');
    expect(await read('.telar/context/a.md')).toBe('new');
    expect(await read('.gitignore')).toBe('.specflow/worktrees/\n');
  });
});

describe('relocateWorktreePath', () => {
  it('moves relative and absolute paths, and leaves them alone before the migration', () => {
    expect(relocateWorktreePath('.specflow/worktrees/r', '.telar')).toBe('.telar/worktrees/r');
    expect(relocateWorktreePath('C:\\repo\\.specflow\\worktrees\\r', '.telar')).toBe('C:\\repo\\.telar\\worktrees\\r');
    expect(relocateWorktreePath('/repo/.specflow/worktrees/r', '.specflow')).toBe('/repo/.specflow/worktrees/r');
  });
});

describe('runs created before the rename', () => {
  const telar = () => createTelar({ repoRoot: repo, bundledWorkflowsDir: BUNDLED, runtime: new FakeRuntime(), commands });

  /** A run waiting on its first task review, rewritten on disk the way the old version left it. */
  async function legacyRun(absolutePath = false): Promise<string> {
    initGit();
    await write('a.txt', 'hello\n');
    await write('.specflow/context/a.md', 'hola');
    commitAll();
    const { engine } = await telar();
    let s = await engine.step((await engine.create('feature', { slug: 'old' })).runId);
    while (s.status === 'awaiting_gate' && s.currentPhase !== 'implement') s = await engine.resolveGate(s.runId, { decision: 'approve' });
    expect(s.worktree!.path).toBe(`.specflow/worktrees/${s.runId}`); // the old folder is used until migrated
    git('branch', '-m', `telar/${s.runId}`, `specflow/${s.runId}`);
    const file = `.specflow/runs/${s.runId}/state.json`;
    const state = JSON.parse(await read(file)) as RunState;
    state.worktree!.branch = `specflow/${s.runId}`;
    if (absolutePath) state.worktree!.path = join(repo, state.worktree!.path);
    await write(file, JSON.stringify(state));
    return s.runId;
  }

  async function finish(runId: string): Promise<RunState> {
    const { engine, worktrees, store } = await telar();
    const before = await store.loadState(runId);
    await writeFile(join(worktrees!.resolve(before.worktree!), 'new.txt'), 'work\n');
    let s = await engine.resume(runId);
    while (s.status === 'awaiting_gate') s = await engine.resolveGate(runId, { decision: 'approve' });
    return s;
  }

  it('continue in .specflow when the migration is not accepted', async () => {
    const runId = await legacyRun();
    const s = await finish(runId);
    expect(s.status).toBe('done');
    expect(s.worktree).toMatchObject({ path: `.specflow/worktrees/${runId}`, branch: `specflow/${runId}` });
    expect(git('log', '--format=%s', `specflow/${runId}`)).toMatch(/^specflow: task/);
    expect(existsSync(join(repo, '.telar'))).toBe(false);
  });

  it.each([['relative', false], ['absolute', true]])('continue on their branch after migrating (%s worktree path)', async (_, absolute) => {
    const runId = await legacyRun(absolute);
    await migrateStateDir(repo);
    const migrated = JSON.parse(await read(`.telar/runs/${runId}/state.json`)) as RunState;
    expect(JSON.stringify(migrated.phases)).not.toContain('"session"'); // tied to the old worktree path
    expect(git('worktree', 'list')).not.toContain('prunable');
    expect(git('status', '--porcelain')).not.toContain('worktrees');

    const s = await finish(runId);
    expect(s.status).toBe('done');
    expect(s.worktree!.branch).toBe(`specflow/${runId}`);
    expect(git('log', '--format=%s', `specflow/${runId}`)).toMatch(/^specflow: task/);
    expect(git('branch', '--list', 'telar/*')).toBe('');

    git('add', '-A');
    git('commit', '-q', '-m', 'migrate');
    const { engine } = await telar();
    await engine.close(runId, 'merge');
    expect(await read('new.txt')).toBe('work\n');
    expect(existsSync(join(repo, '.telar/worktrees', runId))).toBe(false);
  });
});
