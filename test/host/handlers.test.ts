import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeRuntime } from '../../src/core/index.js';
import { loadConfig } from '../../src/host/config.js';
import { remoteEditorPort } from '../../src/host/editor-port.js';
import { createHandlers } from '../../src/host/handlers.js';
import { RepoHub } from '../../src/host/repo-hub.js';
import { RunQueue } from '../../src/host/run-queue.js';
import type { EditorAction, RpcHandlers } from '../../src/shared/protocol.js';
import { ASSETS, MINI, Sandbox, until } from '../helpers.js';

let box: Sandbox;
let hub: RepoHub;
let rpc: RpcHandlers;
let repo: string;
let actions: EditorAction[];
/** Agents of real runs and of test runs, apart so a test can tell which one worked. */
let agents: FakeRuntime;
let trial: FakeRuntime;

beforeEach(async () => {
  box = await Sandbox.create();
  repo = await box.repo('uno');
  actions = [];
  agents = new FakeRuntime();
  trial = new FakeRuntime();
  hub = new RepoHub({ home: box.home, repos: [], assets: ASSETS, runtime: agents, testRuntime: trial });
  const queue = new RunQueue({ max: 2, execute: async (r) => void (await (await hub.get(r.repoId)).engine.step(r.runId)) });
  const editor = remoteEditorPort((a) => actions.push(a));
  rpc = createHandlers({ hub, queue, editor, openerFor: () => editor, attachEditor: () => undefined, config: { editorUrl: '' }, shutdown: () => undefined });
});

afterEach(async () => {
  hub.close();
  await box.remove();
});

const description = 'Entrar con la cuenta de Google';
const newRun = (repoId: string) => rpc.newRun({ repoId, workflowId: 'mini', input: { slug: 'login' }, description });
const atGate = (repoId: string, runId: string, phase = 'capture') =>
  until(async () => {
    const { summary } = await rpc.getRun({ repoId, runId });
    return summary.status === 'awaiting_gate' && summary.currentPhase.id === phase;
  });

describe('repos', () => {
  it('registers, persists and forgets a repo, keeping the other settings', async () => {
    await mkdir(box.home, { recursive: true });
    await writeFile(join(box.home, 'config.json'), JSON.stringify({ runtime: 'fake', custom: 1 }));
    const added = await rpc.addRepo({ path: repo });
    expect(added).toMatchObject({ id: 'uno', path: repo, available: true });
    expect(await rpc.addRepo({ path: repo })).toEqual(added);
    expect((await loadConfig(box.home)).repos).toEqual([{ id: 'uno', name: 'uno', path: repo }]);
    await rpc.removeRepo({ repoId: 'uno' });
    expect(await rpc.listRepos()).toEqual([]);
    expect(JSON.parse(await readFile(join(box.home, 'config.json'), 'utf8'))).toEqual({ runtime: 'fake', custom: 1, repos: [] });
  });

  it('rejects missing folders, folders without git and subfolders of a repo', async () => {
    await mkdir(join(box.dir, 'plain'));
    await mkdir(join(repo, 'src'));
    await expect(rpc.addRepo({ path: join(box.dir, 'nope') })).rejects.toThrow('No existe');
    await expect(rpc.addRepo({ path: join(box.dir, 'plain') })).rejects.toThrow('no es un repositorio git');
    await expect(rpc.addRepo({ path: join(repo, 'src') })).rejects.toThrow('registra su raíz');
  });

  it('lists the runs of every repo, with the same run id in two of them', async () => {
    const a = await rpc.addRepo({ path: repo });
    const b = await rpc.addRepo({ path: await box.repo('dos') });
    const runA = await newRun(a.id);
    const runB = await newRun(b.id);
    expect(runA).toBe(runB);
    expect((await rpc.listRuns({})).map((r) => r.repo.id).sort()).toEqual(['dos', 'uno']);
    expect((await rpc.listRuns({ repoId: 'dos' })).map((r) => r.repo.id)).toEqual(['dos']);
    await atGate(a.id, runA);
    await atGate(b.id, runB);
  });
});

describe('runs', () => {
  beforeEach(async () => void (await rpc.addRepo({ path: repo })));

  it('validates the data of a new run', async () => {
    const create = (input: Record<string, string>, text = description) => rpc.newRun({ repoId: 'uno', workflowId: 'mini', input, description: text });
    await expect(create({})).rejects.toThrow('slug');
    await expect(create({ slug: 'x', otro: 'y' })).rejects.toThrow('otro: El workflow no lo usa');
    await expect(create({ slug: 'x' }, 'corta')).rejects.toThrow('descripción');
    expect(await rpc.listRuns({})).toEqual([]);
  });

  it('goes from gate to gate until done', async () => {
    const runId = await newRun('uno');
    await atGate('uno', runId);
    await rpc.resolveGate({ repoId: 'uno', runId, decision: 'approve', note: 'bien' });
    await atGate('uno', runId, 'requirements');
    const { store } = await hub.get('uno');
    expect(await store.readEvents(runId)).toContainEqual(expect.objectContaining({ type: 'gate.note', note: 'bien' }));
    await rpc.resolveGate({ repoId: 'uno', runId, decision: 'approve' });
    expect((await rpc.getRun({ repoId: 'uno', runId })).summary.status).toBe('done');
  });

  it('applies only one of two simultaneous decisions', async () => {
    const runId = await newRun('uno');
    await atGate('uno', runId);
    const approve = () => rpc.resolveGate({ repoId: 'uno', runId, decision: 'approve' });
    const results = await Promise.allSettled([approve(), approve()]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(actions).toContainEqual(expect.objectContaining({ action: 'notify', level: 'error' }));
    await atGate('uno', runId, 'requirements');
  });

  it('shows an interrupted run as paused and resumes it on request', async () => {
    const { engine } = await hub.get('uno');
    const { runId } = await engine.create('mini', { slug: 'roto' });
    expect((await rpc.listRuns({}))[0]!.status).toBe('paused');
    await rpc.resumeRun({ repoId: 'uno', runId });
    await atGate('uno', runId);
  });

  it('sees workflows edited after the repo was loaded', async () => {
    const ids = async () => (await rpc.listWorkflows({ repoId: 'uno' })).map((w) => w.id);
    expect(await ids()).not.toContain('nuevo');
    await writeFile(join(repo, '.telar', 'workflows', 'nuevo.yaml'), MINI.replace('id: mini', 'id: nuevo'));
    expect(await ids()).toContain('nuevo');
  });
});

describe('workflow editing', () => {
  beforeEach(async () => void (await rpc.addRepo({ path: repo })));
  const workflowFile = (id: string) => join(repo, '.telar', 'workflows', `${id}.yaml`);

  it('points errors to their line, syntax errors included', async () => {
    const bad = MINI.replace('type: human', 'type: humano');
    const check = await rpc.validateWorkflow({ yaml: bad });
    expect(check.ok).toBe(false);
    expect(check.errors[0]).toMatchObject({ path: expect.stringMatching(/^phases\[0\]\.gate\.type/), line: bad.split('\n').findIndex((l) => l.includes('humano')) + 1 });
    expect((await rpc.validateWorkflow({ yaml: 'id: [' })).errors[0]).toMatchObject({ path: '', line: 1 });
    expect(await rpc.validateWorkflow({ yaml: MINI })).toMatchObject({ ok: true, errors: [], warnings: [], phases: [{ id: 'capture' }, {}] });
  });

  it('saves a bundled workflow as a copy in the repo, which then overrides it', async () => {
    const { yaml, origin } = await rpc.getWorkflow({ repoId: 'uno', workflowId: 'bugfix' });
    expect(origin).toBe('bundled');
    const edited = yaml.replace('name: Bugfix', 'name: Bugfix propio');
    await rpc.saveWorkflow({ repoId: 'uno', workflowId: 'bugfix', yaml: edited, base: yaml });

    expect(await readFile(workflowFile('bugfix'), 'utf8')).toBe(edited);
    const after = await rpc.getWorkflow({ repoId: 'uno', workflowId: 'bugfix' });
    expect(after).toMatchObject({ origin: 'project', yaml: edited, summary: { name: 'Bugfix propio' } });
  });

  it('refuses to overwrite changes made meanwhile, to change the id or to save errors', async () => {
    const { yaml } = await rpc.getWorkflow({ repoId: 'uno', workflowId: 'mini' });
    await writeFile(workflowFile('mini'), yaml.replace('name: Mini', 'name: Otro'));
    const mine = yaml.replace('name: Mini', 'name: Mío');
    await expect(rpc.saveWorkflow({ repoId: 'uno', workflowId: 'mini', yaml: mine, base: yaml })).rejects.toThrow('ha cambiado en disco');

    const base = await readFile(workflowFile('mini'), 'utf8');
    await expect(rpc.saveWorkflow({ repoId: 'uno', workflowId: 'mini', yaml: base.replace('id: mini', 'id: otro'), base })).rejects.toThrow('El id no puede cambiar');
    await expect(rpc.saveWorkflow({ repoId: 'uno', workflowId: 'mini', yaml: 'id: [', base })).rejects.toThrow('tiene errores');
    await rpc.saveWorkflow({ repoId: 'uno', workflowId: 'mini', yaml: mine, base });
    expect(await readFile(workflowFile('mini'), 'utf8')).toBe(mine);
  });
});

describe('test runs', () => {
  beforeEach(async () => void (await rpc.addRepo({ path: repo })));
  const draft = MINI.replace('name: Mini', 'name: Mini sin guardar');

  it('runs an unsaved draft with the test runtime only, and says it is a test', async () => {
    const runId = await rpc.testWorkflow({ repoId: 'uno', workflowId: 'mini', yaml: draft, input: { slug: 'login' }, description });
    await atGate('uno', runId);

    expect(trial.calls.map((c) => c.phaseId)).toEqual(['capture']);
    expect(agents.calls).toEqual([]);
    expect((await rpc.listRuns({ repoId: 'uno' })).find((r) => r.runId === runId)).toMatchObject({ test: true });
    expect(await readFile(join(repo, '.telar', 'runs', runId, 'workflow.yaml'), 'utf8')).toBe(draft);

    await rpc.resolveGate({ repoId: 'uno', runId, decision: 'approve' });
    await atGate('uno', runId, 'requirements');
    expect(agents.calls).toEqual([]);
  });

  it('shows the hooks that failed in a run, newest first', async () => {
    const runId = await newRun('uno');
    await atGate('uno', runId);
    const { store } = await hub.get('uno');
    await store.appendEvent(runId, { type: 'hook.failed', hook: 'run.created', command: 'notify', exitCode: 1, output: 'no such command' });
    await store.appendEvent(runId, { type: 'hook.failed', hook: 'gate.waiting', command: 'notify', exitCode: 2, output: '' });
    const { hookFailures } = await rpc.getRun({ repoId: 'uno', runId });
    expect(hookFailures.map((f) => [f.hook, f.exitCode])).toEqual([['gate.waiting', 2], ['run.created', 1]]);
    expect(hookFailures[1]).toMatchObject({ command: 'notify', output: 'no such command' });
  });

  it('keeps real runs on the real runtime', async () => {
    const runId = await newRun('uno');
    await atGate('uno', runId);
    expect(agents.calls).toHaveLength(1);
    expect(trial.calls).toEqual([]);
    expect((await rpc.listRuns({ repoId: 'uno' }))[0]!.test).toBeUndefined();
  });

  it('refuses drafts with errors, of another workflow or without the inputs', async () => {
    const start = (yaml: string, input: Record<string, string> = { slug: 'login' }) => rpc.testWorkflow({ repoId: 'uno', workflowId: 'mini', yaml, input, description });
    await expect(start('id: [')).rejects.toThrow('El borrador tiene errores');
    await expect(start(draft.replace('id: mini', 'id: otro'))).rejects.toThrow('no de «mini»');
    await expect(start(draft, {})).rejects.toThrow('No se puede crear el run');
  });
});

describe('editor actions', () => {
  beforeEach(async () => void (await rpc.addRepo({ path: repo })));

  it('opens files of the repo with absolute paths and nothing outside it', async () => {
    await rpc.openFile({ repoId: 'uno', path: 'package.json', line: 3 });
    expect(actions).toEqual([{ action: 'openFile', path: join(repo, 'package.json'), line: 3 }]);
    await expect(rpc.openFile({ repoId: 'uno', path: '../uno-secreto/x' })).rejects.toThrow('fuera del repositorio');
    await expect(rpc.openArtifact({ repoId: 'uno', runId: '..', artifact: 'capture' })).rejects.toThrow('no válido');
  });

  it('says so when the file does not exist yet', async () => {
    await rpc.openFile({ repoId: 'uno', path: 'src/later.ts' });
    expect(actions).toEqual([{ action: 'notify', level: 'info', text: expect.stringContaining('todavía no existe') }]);
  });

  it('reads text files of registered repos only', async () => {
    expect((await rpc.readFile({ path: join(repo, '.gitignore') })).text).toBe('node_modules/\n');
    await writeFile(join(repo, 'a.bin'), Buffer.from([1, 0, 2]));
    await expect(rpc.readFile({ path: join(repo, 'a.bin') })).rejects.toThrow('binario');
    await writeFile(join(box.dir, 'secret.txt'), 'x');
    await expect(rpc.readFile({ path: join(box.dir, 'secret.txt') })).rejects.toThrow('ningún repo');
    await expect(rpc.readFile({ path: join(repo, '..', 'secret.txt') })).rejects.toThrow('ningún repo');
  });

  it('creates and extends context files', async () => {
    await rpc.openContext({ repoId: 'uno', file: 'tech.md' });
    await rpc.appendContext({ repoId: 'uno', file: 'tech.md', text: 'Usamos ws' });
    await rpc.openContext({ repoId: 'uno', file: 'tech.md' });
    const path = join(repo, '.telar', 'context', 'tech.md');
    expect(await readFile(path, 'utf8')).toBe('Usamos ws\n');
    expect(actions.map((a) => a.action)).toEqual(['openContext', 'notify', 'openContext']);
    expect(actions[1]).toMatchObject({ text: 'Añadido a .telar/context/tech.md.' });
  });
});
