import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { FakeRuntime } from '../../src/core/index.js';
import { RepoHub } from '../../src/host/repo-hub.js';
import { ASSETS, Sandbox, until } from '../helpers.js';

let box: Sandbox;
let hub: RepoHub;
beforeEach(async () => {
  box = await Sandbox.create();
});
afterEach(async () => {
  hub.close();
  await box.remove();
});

/** What Linux sees: the recursive watcher goes deaf after a state.json is replaced by a rename. Only the poll is left. */
it('notices state.json changes by polling, without the watcher, also when they are written by rename', async () => {
  const changes: string[] = [];
  hub = new RepoHub({ home: box.home, repos: [], assets: ASSETS, runtime: new FakeRuntime(), onChange: (id) => changes.push(id), pollMs: 50, fsWatch: false });
  const repo = await hub.add(await box.repo('uno'));
  await hub.get(repo.id);

  const dir = join(repo.path, '.telar', 'runs', 'r1');
  await mkdir(dir, { recursive: true });
  const atomic = async (text: string) => {
    await writeFile(join(dir, 'state.json.tmp'), text);
    await rename(join(dir, 'state.json.tmp'), join(dir, 'state.json'));
  };

  await atomic('{"a":1}'); // a new run
  await until(() => changes.length > 0, 2000);
  changes.length = 0;
  await atomic('{"a":22}'); // replaced again: a new inode
  await until(() => changes.length > 0, 2000);
  changes.length = 0;
  await new Promise((r) => setTimeout(r, 300));
  expect(changes).toEqual([]); // nothing changed: silence
});
