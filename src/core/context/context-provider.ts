import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Validates a context file name (agent-supplied text): a plain `<name>.md`, optional `context/` prefix. */
export function contextFileName(raw: string): string {
  const name = raw.trim().replace(/^context\//, '');
  if (!/^[\w-][\w.-]*\.md$/.test(name)) throw new Error(`Nombre de fichero de contexto no válido: «${raw}»`);
  return name;
}

/** Project context files in `<root>/context/` (product.md, tech.md, structure.md…). */
export class ContextProvider {
  constructor(private readonly root: string) {}

  private get dir() {
    return join(this.root, 'context');
  }

  /** Returns `context/<file>` → text for every file matching the pattern (only `context/*` or `context/<file>`). */
  async resolve(pattern: string): Promise<Record<string, string>> {
    const name = pattern.slice('context/'.length);
    const files = name === '*' ? await readdir(this.dir).catch(() => [] as string[]) : [name];
    const out: Record<string, string> = {};
    for (const file of files.sort()) {
      const text = await readFile(join(this.dir, file), 'utf8').catch(() => undefined);
      if (text !== undefined) out[`context/${file}`] = text;
    }
    return out;
  }

  /** The `.md` file names in `context/`, sorted. */
  async list(): Promise<string[]> {
    const files = await readdir(this.dir).catch(() => [] as string[]);
    return files.filter((f) => f.endsWith('.md')).sort();
  }

  /** Absolute path of a context file, after validating its name. */
  path(file: string): string {
    return join(this.dir, contextFileName(file));
  }

  /** Appends `text` to `context/<file>` as a new paragraph, creating the file if missing. */
  async append(file: string, text: string): Promise<void> {
    const path = this.path(file);
    await mkdir(this.dir, { recursive: true });
    const current = await readFile(path, 'utf8').catch(() => '');
    const separator = current === '' ? '' : current.endsWith('\n') ? '\n' : '\n\n';
    const body = text.trim() + '\n';
    await appendFile(path, separator + body, 'utf8');
  }
}
