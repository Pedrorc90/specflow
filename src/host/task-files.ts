import { execFile } from 'node:child_process';
import type { TaskFile } from '../shared/protocol.js';

/** Files a task changed between two commits. Read from the repo itself: the run's worktree may be gone. */
export async function changedFiles(repo: string, base: string, commit: string): Promise<TaskFile[]> {
  const fields = (await git(repo, ['diff', '--name-status', '--find-renames', '-z', base, commit])).split('\0');
  const files: TaskFile[] = [];
  for (let i = 0; i + 1 < fields.length; ) {
    const status = fields[i++]![0];
    const path = fields[i++]!;
    if (status === 'R' || status === 'C') files.push({ path: fields[i++]!, oldPath: path, status: 'modified' });
    else files.push({ path, status: status === 'A' ? 'added' : status === 'D' ? 'deleted' : 'modified' });
  }
  return files;
}

/** Text of a file in a commit. */
export async function fileAt(repo: string, commit: string, path: string): Promise<string> {
  const text = await git(repo, ['show', `${commit}:${path}`]);
  return text.includes('\0') ? '(fichero binario)\n' : text;
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`No se pudo leer el diff: ${stderr.trim() || error.message}`));
      else resolve(stdout);
    });
  });
}
