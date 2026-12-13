import { execFileSync } from 'node:child_process';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { changedFiles, fileAt } from '../../src/host/task-files.js';
import { Sandbox } from '../helpers.js';

let box: Sandbox;
afterEach(() => box.remove());

it('lists added, modified, deleted and renamed files and reads both sides', async () => {
  box = await Sandbox.create();
  const repo = await box.repo('uno');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'core.autocrlf=false', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  const commit = () => (git('add', '-A'), git('commit', '-q', '-m', 'x'), git('rev-parse', 'HEAD'));
  const long = Array.from({ length: 20 }, (_, i) => `línea ${i}`).join('\n') + '\n';
  await mkdir(join(repo, 'src'));
  await writeFile(join(repo, 'src', 'a ñ.txt'), 'antes\n');
  await writeFile(join(repo, 'old.txt'), long);
  await writeFile(join(repo, 'gone.txt'), 'adiós\n');
  const base = commit();
  await writeFile(join(repo, 'src', 'a ñ.txt'), 'después\n');
  await rename(join(repo, 'old.txt'), join(repo, 'new.txt'));
  await rm(join(repo, 'gone.txt'));
  await writeFile(join(repo, 'bin'), Buffer.from([1, 0, 2]));
  const tip = commit();

  expect((await changedFiles(repo, base, tip)).sort((a, b) => a.path.localeCompare(b.path))).toEqual([
    { path: 'bin', status: 'added' },
    { path: 'gone.txt', status: 'deleted' },
    { path: 'new.txt', oldPath: 'old.txt', status: 'modified' },
    { path: 'src/a ñ.txt', status: 'modified' },
  ]);
  expect(await fileAt(repo, base, 'src/a ñ.txt')).toBe('antes\n');
  expect(await fileAt(repo, tip, 'src/a ñ.txt')).toBe('después\n');
  expect(await fileAt(repo, base, 'old.txt')).toBe(long);
  expect(await fileAt(repo, tip, 'bin')).toContain('binario');
  await expect(fileAt(repo, tip, 'gone.txt')).rejects.toThrow('No se pudo leer');
});
