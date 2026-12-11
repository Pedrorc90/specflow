import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { CommandRunner } from '../engine/gates.js';

export interface WorktreeInfo {
  /** Repo-relative, forward slashes: `.specflow/worktrees/<runId>`. */
  path: string;
  branch: string;
  /** Commit the branch started from. */
  base: string;
  /** The main checkout had uncommitted changes when the worktree was created (they are not in the branch). */
  dirtyBase?: boolean;
}

export interface Worktrees {
  /**
   * Returns the run's worktree, creating it (and running `setup` once) if needed.
   * Idempotent: resuming a run reuses the existing worktree and branch.
   */
  ensure(runId: string, opts?: { existing?: WorktreeInfo; setup?: string }): Promise<WorktreeInfo>;
  /** Absolute path of a worktree. */
  resolve(info: WorktreeInfo): string;
}

export class WorktreeError extends Error {}

const DIR = '.specflow/worktrees';

/** `git worktree` driven through the git CLI (no library): one worktree per run, branch `specflow/<runId>`. */
export class GitWorktrees implements Worktrees {
  constructor(
    private readonly repoRoot: string,
    private readonly commands: CommandRunner,
  ) {}

  resolve(info: WorktreeInfo): string {
    return resolve(this.repoRoot, info.path);
  }

  async ensure(runId: string, opts: { existing?: WorktreeInfo; setup?: string } = {}): Promise<WorktreeInfo> {
    const path = `${DIR}/${runId}`;
    const abs = resolve(this.repoRoot, path);
    const branch = `specflow/${runId}`;

    const inside = await this.git(['rev-parse', '--is-inside-work-tree']).catch(() => '');
    if (inside !== 'true') throw new WorktreeError('La fase de implementación necesita que el proyecto sea un repositorio git.');

    // A folder deleted by hand stays "registered" until `git worktree prune`: require it on disk too.
    const registered = existsSync(abs) && (await this.git(['worktree', 'list', '--porcelain']))
      .split('\n')
      .filter((l) => l.startsWith('worktree '))
      .some((l) => samePath(l.slice('worktree '.length), abs));

    if (registered && opts.existing) return opts.existing;

    let info: WorktreeInfo;
    if (registered) {
      // Created earlier but setup never finished (crash or failed setup): keep it, redo setup below.
      info = { path, branch, base: await this.git(['rev-parse', 'HEAD'], abs) };
    } else {
      await this.git(['worktree', 'prune']); // forget worktrees whose folder was deleted by hand
      const base = await this.git(['rev-parse', 'HEAD']).catch(() => {
        throw new WorktreeError('El repositorio no tiene ningún commit: haz un commit inicial antes de implementar.');
      });
      const branchExists = await this.git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(
        () => true,
        () => false,
      );
      await this.git(branchExists ? ['worktree', 'add', abs, branch] : ['worktree', 'add', '-b', branch, abs, base]);
      await this.excludeWorktreesDir();
      const dirty = (await this.git(['status', '--porcelain', '--', '.', `:(exclude)${'.specflow'}`])).length > 0;
      info = { path, branch, base, ...(dirty ? { dirtyBase: true } : {}) };
    }

    if (opts.setup) {
      const { exitCode, output } = await this.commands.run(opts.setup, abs);
      if (exitCode !== 0) throw new WorktreeError(`El setup del worktree «${opts.setup}» falló (código ${exitCode}):\n${tail(output)}`);
    }
    return info;
  }

  /** Keeps the nested worktrees out of `git status` without touching the user's .gitignore. */
  private async excludeWorktreesDir(): Promise<void> {
    const rel = await this.git(['rev-parse', '--git-path', 'info/exclude']);
    const file = isAbsolute(rel) ? rel : join(this.repoRoot, rel);
    const line = `/${DIR}/`;
    const current = await readFile(file, 'utf8').catch(() => '');
    if (current.split(/\r?\n/).includes(line)) return;
    await appendFile(file, `${current && !current.endsWith('\n') ? '\n' : ''}# specflow\n${line}\n`);
  }

  private git(args: string[], cwd = this.repoRoot): Promise<string> {
    return new Promise((done, fail) => {
      const child = spawn('git', args, { cwd, windowsHide: true });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', (e) => fail(new WorktreeError(`No se pudo ejecutar git: ${e.message}`)));
      child.on('close', (code) =>
        code === 0 ? done(out.trim()) : fail(new WorktreeError(`git ${args.join(' ')} → ${code}: ${err.trim() || out.trim()}`)),
      );
    });
  }
}

function samePath(a: string, b: string): boolean {
  return relative(resolve(a), resolve(b)) === '';
}

function tail(s: string, lines = 15): string {
  return s.trim().split(/\r?\n/).slice(-lines).join('\n');
}
