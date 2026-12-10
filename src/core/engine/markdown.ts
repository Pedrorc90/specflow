/**
 * Generic JSON → Markdown render, used until per-workflow templates (`*.md.hbs`) are supported.
 */
export function renderMarkdown(title: string, json: unknown): string {
  return `# ${title}\n\n${render(json, 2).trim()}\n`;
}

function render(value: unknown, depth: number): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return '_(none)_\n';
    if (value.every(isScalar)) return value.map((v) => `- ${String(v)}`).join('\n') + '\n';
    return value.map((v, i) => `${'#'.repeat(Math.min(depth, 6))} ${label(v, i)}\n\n${render(v, depth + 1)}`).join('\n');
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([k]) => k !== 'schema');
    const scalars = entries.filter(([, v]) => isScalar(v)).map(([k, v]) => `- **${k}:** ${String(v)}`);
    const nested = entries
      .filter(([, v]) => !isScalar(v))
      .map(([k, v]) => `${'#'.repeat(Math.min(depth, 6))} ${k}\n\n${render(v, depth + 1)}`);
    return [scalars.length ? scalars.join('\n') + '\n' : '', ...nested].filter(Boolean).join('\n');
  }
  return `${String(value)}\n`;
}

function isScalar(v: unknown): boolean {
  return v === null || ['string', 'number', 'boolean'].includes(typeof v);
}

function label(v: unknown, i: number): string {
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const id = o.id ?? o.name;
    const title = o.title ?? o.text ?? o.description;
    if (id !== undefined && typeof title === 'string') return `${String(id)} · ${title}`;
    if (id !== undefined || title !== undefined) return String(id ?? title);
  }
  return `#${i + 1}`;
}
