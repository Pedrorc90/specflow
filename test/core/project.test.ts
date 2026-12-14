import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadProject, ProjectConfigError, resolveCommands, type ProjectCommands } from '../../src/core/project/project.js';
import { filesOutsideDesign } from '../../src/core/spec/deviations.js';
import { loadWorkflowOrThrow } from '../../src/core/workflow/loader.js';
import { checkWorkflow } from '../../src/host/workflow-files.js';

let repo: string;
beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'telar-project-'));
});
afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});
const touch = (file: string, text = '') => writeFile(join(repo, file), text);

describe('project commands · detection', () => {
  it('detects npm', async () => {
    await touch('package.json', '{}');
    const p = await loadProject(repo);
    expect(p.source).toBe('detectado: npm');
    expect(p.commands).toEqual({ setup: 'npm install', test: 'npm test', test_one: 'npm test -- --run {name}' });
  });

  it('detects Maven with its test files', async () => {
    await touch('pom.xml', '<project/>');
    const p = await loadProject(repo);
    expect(p.source).toBe('detectado: Maven');
    expect(p.commands.test_one).toBe('mvn -q test -Dtest={name}*');
    expect(p.tests).toContain('**/*Test.java');
  });

  it('detects Gradle and uses the wrapper the platform runs', async () => {
    await touch('build.gradle.kts');
    expect((await loadProject(repo, 'linux')).commands.test).toBe('gradle -q test');
    await touch('gradlew');
    await touch('gradlew.bat');
    expect((await loadProject(repo, 'linux')).commands.test).toBe('./gradlew -q test');
    expect((await loadProject(repo, 'win32')).commands.test).toBe('gradlew.bat -q test');
  });

  it('refuses to guess with no build file, and hands a template to copy', async () => {
    await expect(loadProject(repo)).rejects.toThrow(/Falta \.telar\/project\.yaml.*\n[\s\S]*commands:/);
  });

  it('refuses to guess with several build files', async () => {
    await touch('package.json', '{}');
    await touch('pom.xml');
    await expect(loadProject(repo)).rejects.toThrow(/varios sistemas de build \(npm, Maven\)/);
  });

  it('.telar/project.yaml wins over detection; a wrong one says what is wrong', async () => {
    await touch('package.json', '{}');
    await mkdir(join(repo, '.telar'));
    await touch('.telar/project.yaml', 'commands:\n  test: "make test"\n');
    expect(await loadProject(repo)).toMatchObject({ source: '.telar/project.yaml', commands: { test: 'make test' }, tests: [] });
    await touch('.telar/project.yaml', 'commands:\n  setup: "make"\n');
    await expect(loadProject(repo)).rejects.toThrow(/project\.yaml no es válido\. commands\.test/);
  });
});

const MAVEN: ProjectCommands = {
  source: 'detectado: Maven',
  commands: { setup: 'mvn -q -DskipTests install', test: 'mvn -q test', test_one: 'mvn -q test -Dtest={name}*' },
  tests: [],
};

const workflow = (setup: string, gate: string) => `id: w
version: 1
name: W
worktree: { setup: "${setup}" }
phases:
  - id: fix
    name: Fix
    kind: implement
    agent: { role: implementer }
    output: { artifact: implementation, schema: implementation }
    gate: ${gate}
`;

describe('project commands · substitution', () => {
  it('fills the commands, and the gate args', () => {
    const wf = resolveCommands(loadWorkflowOrThrow(workflow('{{commands.setup}}', '{ type: command, command: "{{commands.test_one}}", args: { name: repro } }'), 'w'), MAVEN);
    expect(wf.worktree?.setup).toBe('mvn -q -DskipTests install');
    expect(wf.phases[0]!.gate.command).toBe('mvn -q test -Dtest=repro*');
  });

  it('fills a command without args', () => {
    const wf = resolveCommands(loadWorkflowOrThrow(workflow('{{commands.setup}}', '{ type: command, command: "{{commands.test}}" }'), 'w'), MAVEN);
    expect(wf.phases[0]!.gate.command).toBe('mvn -q test');
  });

  it('leaves literal commands alone and needs no project for them', () => {
    const wf = loadWorkflowOrThrow(workflow('npm ci', '{ type: command, command: "npm test" }'), 'w');
    expect(resolveCommands(wf, undefined)).toBe(wf);
  });

  it('fails when the project lacks a command the workflow names', () => {
    const wf = loadWorkflowOrThrow(workflow('{{commands.setup}}', '{ type: command, command: "{{commands.test_one}}", args: { name: repro } }'), 'w');
    const project = { ...MAVEN, commands: { test: 'make test' } };
    expect(() => resolveCommands(wf, project)).toThrow(ProjectConfigError);
  });

  it('an unknown command is a validation error on its line', () => {
    const check = checkWorkflow(workflow('{{commands.setup}}', '{ type: command, command: "{{commands.lint}}" }'));
    expect(check.ok).toBe(false);
    expect(check.errors).toEqual([expect.objectContaining({ line: 11, message: expect.stringMatching(/unknown command "commands\.lint"/) })]);
  });

  it('test_one without args.name is a validation error', () => {
    const check = checkWorkflow(workflow('{{commands.setup}}', '{ type: command, command: "{{commands.test_one}}" }'));
    expect(check.errors.map((e) => e.message)).toEqual([expect.stringMatching(/args: \{ name/)]);
  });
});

describe('project commands · deviations', () => {
  const design = { components: [{ files: ['src/main/java/shop/PriceService.java'] }] } as never;
  const files = ['src/main/java/shop/PriceService.java', 'src/test/java/shop/PriceServiceTest.java', 'src/main/java/shop/Other.java', 'gradle.lockfile'].map((path) => ({ path }));

  it('Java tests and Gradle lockfiles are not deviations when the project says what tests are', () => {
    expect(filesOutsideDesign(files, design, ['src/test/**', '**/*Test.java'])).toEqual(['src/main/java/shop/Other.java']);
    expect(filesOutsideDesign(files, design)).toEqual(['src/test/java/shop/PriceServiceTest.java', 'src/main/java/shop/Other.java']);
  });
});
