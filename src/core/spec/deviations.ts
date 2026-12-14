import type { DesignArtifact } from './diagrams.js';
import { globToRegExp } from './glob.js';

/** Files no design is expected to list: lockfiles (npm, yarn, pnpm, bun, Gradle) and JS tests. */
const IGNORED = [
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|gradle\.lockfile)$/,
  /(^|\/)gradle\/dependency-locks\/[^/]+\.lockfile$/,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(^|\/)__tests__\//,
];

/**
 * Files a task touched that no design component lists (deterministic check, independent of what the agent reports).
 * A component file ending in `/` (or naming a directory) covers everything under it.
 * `testGlobs`: the project's test files (`tests` in `.telar/project.yaml`), ignored like the JS ones.
 */
export function filesOutsideDesign(files: { path: string }[], design: Pick<DesignArtifact, 'components'>, testGlobs: readonly string[] = []): string[] {
  const ignored = [...IGNORED, ...testGlobs.map(globToRegExp)];
  const known = design.components.flatMap((c) => c.files).map((f) => f.replace(/\\/g, '/').replace(/^\.\//, ''));
  const covered = (path: string) => known.some((k) => path === k || path.startsWith(k.endsWith('/') ? k : `${k}/`));
  return files
    .map((f) => f.path.replace(/\\/g, '/'))
    .filter((p) => !ignored.some((re) => re.test(p)) && !covered(p));
}
