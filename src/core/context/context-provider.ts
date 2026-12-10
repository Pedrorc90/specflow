import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Project context files in `<root>/context/` (product.md, tech.md, structure.md…). */
export class ContextProvider {
  constructor(private readonly root: string) {}

  /** Returns `context/<file>` → text for every file matching the pattern (only `context/*` or `context/<file>`). */
  async resolve(pattern: string): Promise<Record<string, string>> {
    const dir = join(this.root, 'context');
    const name = pattern.slice('context/'.length);
    const files = name === '*' ? await readdir(dir).catch(() => [] as string[]) : [name];
    const out: Record<string, string> = {};
    for (const file of files.sort()) {
      const text = await readFile(join(dir, file), 'utf8').catch(() => undefined);
      if (text !== undefined) out[`context/${file}`] = text;
    }
    return out;
  }
}
