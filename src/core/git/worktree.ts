import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { CommandRunner } from '../engine/gates.js';
import { LEGACY_STATE_DIR, STATE_DIR } from '../migration/state-dir.js';

export interface WorktreeInfo {
  /** Repo-relative, forward slashes: `.telar/worktrees/<runId>`. */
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
  head(info: WorktreeInfo): Promise<string>;
  /** Commits everything the agent changed (checkpoint per task); returns HEAD, unchanged if there was nothing to commit. */
  commit(info: WorktreeInfo, message: string): Promise<string>;
  /** Lines added/removed per file between `from` and HEAD. */
  numstat(info: WorktreeInfo, from: string): Promise<{ path: string; added: number; removed: number }[]>;
  /** Unified diff between two commits of the worktree. */
  diff(info: WorktreeInfo, from: string, to: string): Promise<string>;
  /** Moves the run branch back to `commit`, dropping everything after it (only ever used on the run branch). */
  resetTo(info: WorktreeInfo, commit: string): Promise<void>;
  /** Branch checked out in the main checkout (the merge target). */
  currentBranch(): Promise<string>;
  /**
   * Merges the run branch into the main checkout's current branch with --no-ff. Refuses a dirty checkout and
   * aborts on conflicts, so the user's tree is never left half-merged. Returns the merge commit.
   */
  merge(info: WorktreeInfo): Promise<string>;
  /** Removes the worktree folder; deletes the branch too when asked. */
  remove(info: WorktreeInfo, opts: { deleteBranch: boolean }): Promise<void>;
}

export class WorktreeError extends Error {}

/** Commit prefix of a run: runs created before the rename keep the `specflow` one of their branch. */
export function commitPrefix(info: WorktreeInfo): string {
  return info.branch.startsWith('specflow/') ? 'specflow' : 'telar';
}

/** `git worktree` driven through the git CLI (no library): one worktree per run, branch `telar/<runId>`. */
export class GitWorktrees implements Worktrees {
  constructor(
    private readonly repoRoot: string,
    private readonly commands: CommandRunner,
    private readonly stateDir: string = STATE_DIR,
  ) {}

  resolve(info: WorktreeInfo): string {
    return resolve(this.repoRoot, info.path);
  }

  async ensure(runId: string, opts: { existing?: WorktreeInfo; setup?: string } = {}): Promise<WorktreeInfo> {
    const path = `${this.stateDir}/worktrees/${runId}`;
    const abs = resolve(this.repoRoot, path);
    const branch = opts.existing?.branch ?? `telar/${runId}`;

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
      const current = await this.git(['rev-parse', '--abbrev-ref', 'HEAD'], abs);
      info = { path, branch: current, base: await this.git(['rev-parse', 'HEAD'], abs) };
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
      const dirty = (await this.git(['status', '--porcelain', '--', '.', `:(exclude)${STATE_DIR}`, `:(exclude)${LEGACY_STATE_DIR}`])).length > 0;
      info = { path, branch, base, ...(dirty ? { dirtyBase: true } : {}) };
    }

    if (opts.setup) {
      const { exitCode, output } = await this.commands.run(opts.setup, abs);
      if (exitCode !== 0) throw new WorktreeError(`El setup del worktree «${opts.setup}» falló (código ${exitCode}):\n${tail(output)}`);
      // Files the setup creates (lockfiles…) get their own commit instead of landing in the first task's diff.
      await this.commit(info, `${commitPrefix(info)}: worktree setup (${opts.setup})`);
    }
    return info;
  }

  head(info: WorktreeInfo): Promise<string> {
    return this.git(['rev-parse', 'HEAD'], this.resolve(info));
  }

  async commit(info: WorktreeInfo, message: string): Promise<string> {
    const cwd = this.resolve(info);
    // node_modules is excluded explicitly: `setup` installs it and not every repo ignores it.
    await this.git(['add', '-A', '--', '.', ':(exclude)node_modules'], cwd);
    const staged = await this.git(['diff', '--cached', '--quiet'], cwd).then(
      () => false,
      () => true,
    );
    if (staged) {
      const identity = await this.git(['config', 'user.email'], cwd).then(
        () => [],
        () => ['-c', 'user.name=Telar', '-c', 'user.email=telar@localhost'],
      );
      // Internal checkpoints on the run branch; the npm test gate validates, not the user's commit hooks.
      await this.git([...identity, 'commit', '--no-verify', '-q', '-m', message], cwd);
    }
    return this.head(info);
  }

  async numstat(info: WorktreeInfo, from: string): Promise<{ path: string; added: number; removed: number }[]> {
    const out = await this.git(['diff', '--numstat', from, 'HEAD'], this.resolve(info));
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [added, removed, ...path] = line.split('\t');
        // Binary files report "-": count them as 0 lines.
        return { path: path.join('\t'), added: Number(added) || 0, removed: Number(removed) || 0 };
      });
  }

  diff(info: WorktreeInfo, from: string, to: string): Promise<string> {
    return this.git(['diff', '--no-color', '--find-renames', from, to], this.resolve(info), false);
  }

  async resetTo(info: WorktreeInfo, commit: string): Promise<void> {
    await this.git(['reset', '--hard', '-q', commit], this.resolve(info));
  }

  currentBranch(): Promise<string> {
    return this.git(['rev-parse', '--abbrev-ref', 'HEAD']);
  }

  async merge(info: WorktreeInfo): Promise<string> {
    const target = await this.currentBranch();
    if (target === 'HEAD') throw new WorktreeError('Tu checkout no está en ninguna rama (HEAD separado): cambia a una rama antes de fusionar.');
    const dirty = await this.git(['status', '--porcelain', '--untracked-files=no']);
    if (dirty) throw new WorktreeError(`Tu checkout tiene cambios sin commitear; haz commit o stash antes de fusionar:\n${dirty}`);
    const identity = await this.git(['config', 'user.email']).then(
      () => [],
      () => ['-c', 'user.name=Telar', '-c', 'user.email=telar@localhost'],
    );
    try {
      await this.git([...identity, 'merge', '--no-ff', '--no-edit', '-m', `Merge ${info.branch} (${commitPrefix(info)})`, info.branch]);
    } catch (e) {
      const conflicts = await this.git(['diff', '--name-only', '--diff-filter=U']).catch(() => '');
      await this.git(['merge', '--abort']).catch(() => undefined);
      throw new WorktreeError(
        conflicts
          ? `La fusión en «${target}» tiene conflictos y se ha cancelado; tu rama queda como estaba:\n${conflicts}`
          : `No se pudo fusionar en «${target}»: ${(e as Error).message}`,
      );
    }
    return this.git(['rev-parse', 'HEAD']);
  }

  async remove(info: WorktreeInfo, opts: { deleteBranch: boolean }): Promise<void> {
    const abs = this.resolve(info);
    if (existsSync(abs)) await this.git(['worktree', 'remove', '--force', abs]);
    await this.git(['worktree', 'prune']);
    if (opts.deleteBranch) await this.git(['branch', '-D', info.branch]).catch(() => undefined);
  }

  /** Keeps the nested worktrees out of `git status` without touching the user's .gitignore. */
  private async excludeWorktreesDir(): Promise<void> {
    const rel = await this.git(['rev-parse', '--git-path', 'info/exclude']);
    const file = isAbsolute(rel) ? rel : join(this.repoRoot, rel);
    const line = `/${this.stateDir}/worktrees/`;
    const current = await readFile(file, 'utf8').catch(() => '');
    if (current.split(/\r?\n/).includes(line)) return;
    await appendFile(file, `${current && !current.endsWith('\n') ? '\n' : ''}# telar\n${line}\n`);
  }

  private git(args: string[], cwd = this.repoRoot, trim = true): Promise<string> {
    return new Promise((done, fail) => {
      const child = spawn('git', args, { cwd, windowsHide: true });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', (e) => fail(new WorktreeError(`No se pudo ejecutar git: ${e.message}`)));
      child.on('close', (code) =>
        code === 0 ? done(trim ? out.trim() : out) : fail(new WorktreeError(`git ${args.join(' ')} → ${code}: ${err.trim() || out.trim()}`)),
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
