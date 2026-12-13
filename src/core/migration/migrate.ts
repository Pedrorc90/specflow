import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { RunStore } from '../store/run-store.js';
import { LEGACY_STATE_DIR, STATE_DIR } from './state-dir.js';

const exec = promisify(execFile);

/** `pending`: only the legacy folder exists. `conflict`: both do, and nothing may be touched. */
export function migrationStatus(repoRoot: string): 'none' | 'pending' | 'conflict' {
  if (!existsSync(join(repoRoot, LEGACY_STATE_DIR))) return 'none';
  return existsSync(join(repoRoot, STATE_DIR)) ? 'conflict' : 'pending';
}

/**
 * Moves `.specflow/` to `.telar/` (`git mv` when it is versioned). Call it only after the user confirms.
 * `staged` tells whether the move is waiting for a commit.
 */
export async function migrateStateDir(repoRoot: string): Promise<{ staged: boolean }> {
  const status = migrationStatus(repoRoot);
  if (status === 'none') throw new Error(`No hay ninguna carpeta ${LEGACY_STATE_DIR}/ que migrar.`);
  if (status === 'conflict') throw new Error(`Existen ${LEGACY_STATE_DIR}/ y ${STATE_DIR}/: no se ha tocado ninguna.`);

  const git = async (...args: string[]) => (await exec('git', args, { cwd: repoRoot, windowsHide: true })).stdout.trim();
  const inRepo = (await git('rev-parse', '--is-inside-work-tree').catch(() => '')) === 'true';
  const staged = inRepo && (await git('ls-files', '--', LEGACY_STATE_DIR)) !== '';

  if (staged) await git('mv', LEGACY_STATE_DIR, STATE_DIR);
  else await rename(join(repoRoot, LEGACY_STATE_DIR), join(repoRoot, STATE_DIR));

  await mirrorIgnoreRules(join(repoRoot, '.gitignore'));
  if (inRepo) {
    await mirrorIgnoreRules(resolve(repoRoot, await git('rev-parse', '--git-path', 'info/exclude')));
    await repairWorktrees(repoRoot, git);
  }
  await dropWorktreeSessions(new RunStore(join(repoRoot, STATE_DIR)));
  return { staged };
}

/** Adds a `.telar` twin after each rule about `.specflow`, so what was ignored stays ignored. Old rules are kept. */
async function mirrorIgnoreRules(file: string): Promise<void> {
  const text = await readFile(file, 'utf8').catch(() => '');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const present = new Set(lines);
  const next = lines.flatMap((line) => {
    if (line.startsWith('#') || !line.includes(LEGACY_STATE_DIR)) return [line];
    const twin = line.replaceAll(LEGACY_STATE_DIR, STATE_DIR);
    if (present.has(twin)) return [line];
    present.add(twin);
    return [line, twin];
  });
  if (next.length !== lines.length) await writeFile(file, next.join(eol), 'utf8');
}

/** Git stores absolute worktree paths: without a repair it treats moved worktrees as deleted and prunes them. */
async function repairWorktrees(repoRoot: string, git: (...args: string[]) => Promise<string>): Promise<void> {
  const dir = join(repoRoot, STATE_DIR, 'worktrees');
  const moved = (await readdir(dir).catch(() => [])).map((name) => join(dir, name)).filter((path) => existsSync(join(path, '.git')));
  if (!moved.length) return;
  await git('worktree', 'repair', ...moved).catch((e: Error) => {
    throw new Error(`La carpeta ya está en ${STATE_DIR}/, pero git no ha podido reparar los worktrees: ${e.message}`);
  });
}

/** Claude Code looks sessions up by working directory, so those started in a moved worktree cannot be resumed. */
async function dropWorktreeSessions(store: RunStore): Promise<void> {
  for (const runId of await store.listRuns()) {
    const state = await store.loadState(runId).catch(() => undefined);
    if (!state?.worktree) continue;
    for (const phase of Object.values(state.phases)) {
      delete phase.session;
      for (const task of Object.values(phase.tasks ?? {})) delete task.session;
    }
    await store.saveState(state);
  }
}
