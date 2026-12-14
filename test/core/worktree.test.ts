import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CommandRunner } from '../../src/core/engine/gates.js';
import { GitWorktrees, WorktreeError } from '../../src/core/git/worktree.js';

class RecordingCommands implements CommandRunner {
  readonly calls: { command: string; cwd: string }[] = [];
  constructor(private readonly exitCode = 0) {}
  async run(command: string, cwd: string) {
    this.calls.push({ command, cwd });
    return { exitCode: this.exitCode, output: 'setup output' };
  }
}

let repo: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'telar-wt-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  await writeFile(join(repo, 'a.txt'), 'hello\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
});
afterEach(async () => {
  await rm(repo, { recursive: true, force: true, maxRetries: 3 });
});

describe('GitWorktrees', () => {
  it('creates a worktree on its own branch from HEAD and runs setup once inside it', async () => {
    const commands = new RecordingCommands();
    const wt = new GitWorktrees(repo, commands);
    const info = await wt.ensure('2026-12-11-x', { setup: 'npm install' });

    expect(info).toEqual({ path: '.telar/worktrees/2026-12-11-x', branch: 'telar/2026-12-11-x', base: git('rev-parse', 'HEAD') });
    expect(existsSync(join(wt.resolve(info), 'a.txt'))).toBe(true);
    expect(git('branch', '--list', 'telar/*')).toContain('telar/2026-12-11-x');
    expect(commands.calls).toEqual([{ command: 'npm install', cwd: wt.resolve(info) }]);

    // Resume: same info back, no second setup.
    expect(await wt.ensure('2026-12-11-x', { existing: info, setup: 'npm install' })).toBe(info);
    expect(commands.calls).toHaveLength(1);
  });

  it('remembers the commit of what setup changed, so the work of the run is counted after it', async () => {
    const lockfile: CommandRunner = { run: async (_command, cwd) => (await writeFile(join(cwd, 'package-lock.json'), '{}\n'), { exitCode: 0, output: '' }) };
    const wt = new GitWorktrees(repo, lockfile);
    const info = await wt.ensure('r1', { setup: 'npm install' });
    expect(info.setupCommit).toBe(await wt.head(info));
    await writeFile(join(wt.resolve(info), 'b.txt'), 'work\n');
    await wt.commit(info, 'task');
    expect((await wt.numstat(info, info.setupCommit!)).map((f) => f.path)).toEqual(['b.txt']);
    expect((await wt.numstat(info, info.base, info.setupCommit)).map((f) => f.path)).toEqual(['package-lock.json']);

    // A setup that changes nothing leaves no setup commit.
    expect((await new GitWorktrees(repo, new RecordingCommands()).ensure('r2', { setup: 'true' })).setupCommit).toBeUndefined();
  });

  it('keeps the worktree out of git status via info/exclude, once', async () => {
    const wt = new GitWorktrees(repo, new RecordingCommands());
    await wt.ensure('r1');
    await wt.ensure('r2');
    expect(git('status', '--porcelain')).toBe('');
    const exclude = await readFile(join(repo, '.git', 'info', 'exclude'), 'utf8');
    expect(exclude.match(/\/\.telar\/worktrees\//g)).toHaveLength(1);
  });

  it('flags uncommitted changes in the main checkout', async () => {
    await writeFile(join(repo, 'a.txt'), 'changed\n');
    const info = await new GitWorktrees(repo, new RecordingCommands()).ensure('r');
    expect(info.dirtyBase).toBe(true);
  });

  it('redoes setup when a previous setup failed', async () => {
    await expect(new GitWorktrees(repo, new RecordingCommands(1)).ensure('r', { setup: 'npm install' })).rejects.toThrow(/setup.*falló/s);
    const ok = new RecordingCommands();
    const info = await new GitWorktrees(repo, ok).ensure('r', { setup: 'npm install' });
    expect(info.branch).toBe('telar/r');
    expect(ok.calls).toHaveLength(1);
  });

  it('recreates a worktree deleted by hand, reusing its branch', async () => {
    const wt = new GitWorktrees(repo, new RecordingCommands());
    const info = await wt.ensure('r');
    await rm(wt.resolve(info), { recursive: true, force: true });
    const again = await wt.ensure('r');
    expect(existsSync(join(wt.resolve(again), 'a.txt'))).toBe(true);
  });

  it('merges the run branch with --no-ff and removes the worktree, keeping the branch', async () => {
    const wt = new GitWorktrees(repo, new RecordingCommands());
    const info = await wt.ensure('m');
    await writeFile(join(wt.resolve(info), 'new.txt'), 'x\n');
    await wt.commit(info, 'task 1');

    const merge = await wt.merge(info);
    expect(git('log', '-1', '--format=%P')).toMatch(/^\w+ \w+$/); // two parents: --no-ff
    expect(merge).toBe(git('rev-parse', 'HEAD'));
    expect(existsSync(join(repo, 'new.txt'))).toBe(true);

    await wt.remove(info, { deleteBranch: false });
    expect(existsSync(wt.resolve(info))).toBe(false);
    expect(git('branch', '--list', 'telar/m')).toContain('telar/m');
  });

  it('refuses to merge into a dirty checkout and aborts on conflicts', async () => {
    const wt = new GitWorktrees(repo, new RecordingCommands());
    const info = await wt.ensure('c');
    await writeFile(join(wt.resolve(info), 'a.txt'), 'from branch\n');
    await wt.commit(info, 'task 1');

    await writeFile(join(repo, 'a.txt'), 'local edit\n');
    await expect(wt.merge(info)).rejects.toThrow(/sin commitear/);

    git('commit', '-qam', 'main diverges');
    await expect(wt.merge(info)).rejects.toThrow(/conflictos[\s\S]*a\.txt/);
    expect(git('status', '--porcelain')).toBe(''); // merge aborted, tree clean
  });

  it('removes the worktree and deletes the branch when discarding', async () => {
    const wt = new GitWorktrees(repo, new RecordingCommands());
    const info = await wt.ensure('d');
    await wt.remove(info, { deleteBranch: true });
    expect(git('branch', '--list', 'telar/d')).toBe('');
  });

  it('explains when the project is not a git repository', async () => {
    const plain = await mkdtemp(join(tmpdir(), 'telar-nogit-'));
    try {
      await expect(new GitWorktrees(plain, new RecordingCommands()).ensure('r')).rejects.toThrow(WorktreeError);
    } finally {
      await rm(plain, { recursive: true, force: true });
    }
  });
});
