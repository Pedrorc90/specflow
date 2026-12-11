import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContextProvider, contextFileName } from '../../src/core/context/context-provider.js';

describe('contextFileName', () => {
  it('accepts a plain .md name, with or without the context/ prefix', () => {
    expect(contextFileName('structure.md')).toBe('structure.md');
    expect(contextFileName('context/tech-notes.md')).toBe('tech-notes.md');
  });

  it.each(['../secrets.md', '/etc/passwd.md', 'C:\\x.md', 'a/b.md', '.hidden.md', 'notes.txt', ''])('rejects %j', (raw) => {
    expect(() => contextFileName(raw)).toThrow();
  });
});

describe('ContextProvider', () => {
  let root: string;
  let provider: ContextProvider;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'specflow-ctx-'));
    provider = new ContextProvider(root);
  });

  it('lists only .md files, sorted, and an empty list when the folder is missing', async () => {
    expect(await provider.list()).toEqual([]);
    await mkdir(join(root, 'context'));
    await writeFile(join(root, 'context', 'tech.md'), '');
    await writeFile(join(root, 'context', 'product.md'), '');
    await writeFile(join(root, 'context', 'notes.txt'), '');
    expect(await provider.list()).toEqual(['product.md', 'tech.md']);
  });

  it('appends a learning after existing text, creating the file if needed', async () => {
    await provider.append('structure.md', 'First.');
    await provider.append('context/structure.md', 'Second.\n');
    expect(await readFile(join(root, 'context', 'structure.md'), 'utf8')).toBe('First.\n\nSecond.\n');
  });

  it('refuses to write outside context/', async () => {
    await expect(provider.append('../escape.md', 'x')).rejects.toThrow();
  });
});
