import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, YAMLParseError } from 'yaml';
import { z } from 'zod';
import type { Workflow } from '../workflow/schema.js';

/** Command keys a workflow can name as `{{commands.<key>}}`. */
export const COMMAND_KEYS = ['setup', 'test', 'test_one'] as const;
export type CommandKey = (typeof COMMAND_KEYS)[number];

export const ProjectSpec = z
  .object({
    commands: z
      .object({
        setup: z.string().min(1).optional(),
        test: z.string().min(1),
        /** `{name}` is filled in by the gate's `args.name`. */
        test_one: z.string().min(1).optional(),
      })
      .strict(),
    /** Globs of test files: they never count as deviations from the design. */
    tests: z.array(z.string().min(1)).default([]),
  })
  .strict();

export type ProjectCommands = z.infer<typeof ProjectSpec> & {
  /** Where the commands come from, for the UI: «.telar/project.yaml» or «detectado: Maven». */
  source: string;
};

export const PROJECT_FILE = '.telar/project.yaml';

export const PROJECT_TEMPLATE = `# ${PROJECT_FILE}
commands:
  setup: "mvn -q -DskipTests install"
  test: "mvn -q test"
  test_one: "mvn -q test -Dtest={name}*"   # {name} lo rellena la gate
tests:
  - "src/test/**"
  - "**/*Test.java"
`;

export class ProjectConfigError extends Error {}

/** Reads `.telar/project.yaml`, or detects npm / Maven / Gradle from the repo's build files. */
export async function loadProject(repoRoot: string, platform: NodeJS.Platform = process.platform): Promise<ProjectCommands> {
  const file = join(repoRoot, PROJECT_FILE);
  const text = await readFile(file, 'utf8').catch(() => undefined);
  if (text !== undefined) return { ...parseProject(text), source: PROJECT_FILE };
  return detectProject(repoRoot, platform);
}

export function parseProject(text: string): z.infer<typeof ProjectSpec> {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (e) {
    const line = (e as YAMLParseError).linePos?.[0]?.line;
    throw new ProjectConfigError(`${PROJECT_FILE}${line ? `, línea ${line}` : ''}: YAML inválido. ${(e as Error).message}`);
  }
  const r = ProjectSpec.safeParse(raw ?? {});
  if (r.success) return r.data;
  const issues = r.error.issues.map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`).join('; ');
  throw new ProjectConfigError(`${PROJECT_FILE} no es válido. ${issues}`);
}

const exists = (p: string) => access(p).then(() => true, () => false);

export async function detectProject(repoRoot: string, platform: NodeJS.Platform = process.platform): Promise<ProjectCommands> {
  const [npm, maven, gradle, gradleKts] = await Promise.all(['package.json', 'pom.xml', 'build.gradle', 'build.gradle.kts'].map((f) => exists(join(repoRoot, f))));
  const found: ProjectCommands[] = [];
  if (npm) {
    found.push({ source: 'detectado: npm', commands: { setup: 'npm install', test: 'npm test', test_one: 'npm test -- --run {name}' }, tests: [] });
  }
  if (maven) {
    found.push({
      source: 'detectado: Maven',
      commands: { setup: 'mvn -q -DskipTests install', test: 'mvn -q test', test_one: 'mvn -q test -Dtest={name}*' },
      tests: ['src/test/**', '**/*Test.java'],
    });
  }
  if (gradle || gradleKts) {
    const wrapper = platform === 'win32' ? 'gradlew.bat' : 'gradlew';
    const g = (await exists(join(repoRoot, wrapper))) ? (platform === 'win32' ? 'gradlew.bat' : './gradlew') : 'gradle';
    found.push({
      source: 'detectado: Gradle',
      commands: { setup: `${g} -q assemble`, test: `${g} -q test`, test_one: `${g} -q test --tests {name}` },
      tests: ['src/test/**', '**/*Test.java', '**/*Test.kt'],
    });
  }
  if (found.length === 1) return found[0]!;
  const why = found.length ? `hay varios sistemas de build (${found.map((f) => f.source.replace('detectado: ', '')).join(', ')})` : 'no se reconoce el sistema de build (ni package.json, ni pom.xml, ni build.gradle)';
  throw new ProjectConfigError(`Falta ${PROJECT_FILE}: ${why}. Crea el fichero, por ejemplo:\n\n${PROJECT_TEMPLATE}`);
}

const COMMAND_REF = /\{\{\s*commands\.([\w-]+)\s*\}\}/g;

/** Command keys a string names, as `{{commands.<key>}}`. */
export function commandRefs(text: string): string[] {
  return [...text.matchAll(COMMAND_REF)].map((m) => m[1]!);
}

/** Whether a workflow names project commands (a workflow with literal commands needs no project). */
export function usesProjectCommands(wf: Workflow): boolean {
  return [wf.worktree?.setup, ...wf.phases.map((p) => p.gate.command)].some((t) => t !== undefined && commandRefs(t).length > 0);
}

/**
 * The single place where `{{commands.<key>}}` and the gate's `{name}` are filled in.
 * Runs before anything reads `worktree.setup` or `gate.command` (shell allowlist, gate, worktree).
 */
export function resolveCommands(wf: Workflow, project: ProjectCommands | undefined): Workflow {
  if (!usesProjectCommands(wf)) return wf;
  if (!project) throw new ProjectConfigError(`El workflow «${wf.id}» usa comandos del proyecto y este run no los tiene.`);
  const fill = (text: string, args: Record<string, string> = {}) =>
    text
      .replace(COMMAND_REF, (_, key: string) => {
        const cmd = project.commands[key as CommandKey];
        if (!cmd) throw new ProjectConfigError(`El proyecto (${project.source}) no define commands.${key}, que usa el workflow «${wf.id}».`);
        return cmd;
      })
      .replace(/\{(\w+)\}/g, (whole, name: string) => args[name] ?? whole);
  return {
    ...wf,
    ...(wf.worktree?.setup ? { worktree: { ...wf.worktree, setup: fill(wf.worktree.setup) } } : {}),
    phases: wf.phases.map((p) => (p.gate.command ? { ...p, gate: { ...p.gate, command: fill(p.gate.command, p.gate.args) } } : p)),
  };
}
