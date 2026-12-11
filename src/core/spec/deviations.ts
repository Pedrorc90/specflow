import type { DesignArtifact } from './diagrams.js';

/** Files no design is expected to list: lockfiles and tests. */
const IGNORED = [/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb)$/, /\.(test|spec)\.[cm]?[jt]sx?$/, /(^|\/)__tests__\//];

/**
 * Files a task touched that no design component lists (deterministic check, independent of what the agent reports).
 * A component file ending in `/` (or naming a directory) covers everything under it.
 */
export function filesOutsideDesign(files: { path: string }[], design: Pick<DesignArtifact, 'components'>): string[] {
  const known = design.components.flatMap((c) => c.files).map((f) => f.replace(/\\/g, '/').replace(/^\.\//, ''));
  const covered = (path: string) => known.some((k) => path === k || path.startsWith(k.endsWith('/') ? k : `${k}/`));
  return files
    .map((f) => f.path.replace(/\\/g, '/'))
    .filter((p) => !IGNORED.some((re) => re.test(p)) && !covered(p));
}
