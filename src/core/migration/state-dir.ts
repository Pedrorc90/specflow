import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const STATE_DIR = '.telar';
/** Name of the state folder before Specflow became Telar. */
export const LEGACY_STATE_DIR = '.specflow';

/** The folder a project works in: a legacy one stays in use until the user accepts the migration. */
export function activeStateDir(repoRoot: string): string {
  if (existsSync(join(repoRoot, STATE_DIR))) return STATE_DIR;
  return existsSync(join(repoRoot, LEGACY_STATE_DIR)) ? LEGACY_STATE_DIR : STATE_DIR;
}

/** Worktree paths (relative or absolute) saved before the migration, pointed at the folder in use now. */
export function relocateWorktreePath(path: string, stateDir: string): string {
  if (stateDir !== STATE_DIR) return path;
  return path.replace(/(^|[\\/])\.specflow(?=[\\/]worktrees[\\/])/, `$1${STATE_DIR}`);
}
