import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import Handlebars from 'handlebars';
import { renderMarkdown } from './markdown.js';

/**
 * Renders an artifact's `.md` with the phase's `*.md.hbs` template, looked up in each dir in order
 * (project `.specflow/templates` first, then the bundled ones). Falls back to the generic render.
 */
export class MarkdownRenderer {
  private readonly hbs = Handlebars.create();

  constructor(private readonly dirs: ReadonlyArray<string | undefined> = []) {}

  async render(title: string, json: unknown, template?: string): Promise<string> {
    const source = template ? await this.find(template) : undefined;
    if (source === undefined) return renderMarkdown(title, json);
    return this.hbs.compile(source, { noEscape: true })({ title, ...(json as object) });
  }

  private async find(template: string): Promise<string | undefined> {
    for (const dir of this.dirs) {
      if (!dir) continue;
      const text = await readFile(join(dir, template), 'utf8').catch(() => undefined);
      if (text !== undefined) return text;
    }
    return undefined;
  }
}
