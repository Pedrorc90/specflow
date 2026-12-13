/**
 * Fills an editor URL template (`vscode://file/{path}:{line}`, `idea://open?file={path}&line={line}`).
 * Returns undefined when there is no template: the file is shown in the page instead.
 */
export function editorLink(template: string | undefined, path: string, line = 1): string | undefined {
  if (!template?.trim()) return undefined;
  const full = path.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/%3A/gi, ':');
  // Function replacements: a `$` in the path is not a replacement pattern.
  return template
    .trim()
    .replace('/{path}', () => `/${full.replace(/^\//, '')}`)
    .replace('{path}', () => full)
    .replace('{line}', String(line));
}
