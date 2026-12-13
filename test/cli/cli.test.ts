import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type CliContext } from '../../src/cli/main.js';
import { FakeRuntime, type AgentRuntime } from '../../src/core/index.js';
import { startServer, type TelarServer } from '../../src/server/serve.js';
import type { RunSummary } from '../../src/shared/protocol.js';
import { ASSETS, HeldRuntime, Sandbox, until } from '../helpers.js';

let box: Sandbox;
let server: TelarServer | undefined;
let opened: string[];

beforeEach(async () => {
  box = await Sandbox.create();
  opened = [];
});

afterEach(async () => {
  await server?.close();
  server = undefined;
  await box.remove();
});

const start = async (runtime: AgentRuntime = new FakeRuntime()) => (server = await startServer({ home: box.home, assets: ASSETS, port: 0, runtime }));

async function telar(...argv: string[]): Promise<{ code: number | undefined; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const ctx: CliContext = { home: box.home, assets: ASSETS, script: '', out: (t) => out.push(t), err: (t) => err.push(t), openBrowser: (u) => opened.push(u) };
  const code = await main(argv, ctx);
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const runs = async () => JSON.parse((await telar('runs', '--json')).out) as RunSummary[];
const settled = (runId: string) =>
  until(async () => {
    const run = (await runs()).find((r) => r.runId === runId)!;
    return ['running', 'queued'].includes(run.status) ? undefined : run;
  }, 60_000);

describe('telar', () => {
  it('says how to start the server when it is not running', async () => {
    const r = await telar('runs');
    expect(r.code).toBe(1);
    expect(r.err).toContain('telar serve');
  });

  it('explains wrong usage', async () => {
    expect((await telar('nope')).code).toBe(2);
    expect((await telar('runs', '--nope')).code).toBe(2);
    expect((await telar('run', 'feature')).err).toContain('Falta --repo');
    expect((await telar('request-changes', 'x')).err).toContain('Falta --note');
  });

  it('takes a feature from the first gate to done', async () => {
    await start();
    const repo = await box.repo('demo');
    expect((await telar('repos', 'add', repo)).out).toContain('demo');
    const created = await telar('run', 'feature', '--repo', repo, '--input', 'slug=login', '--description', 'Entrar con la cuenta de Google');
    expect(created).toMatchObject({ code: 0, err: '' });
    const runId = created.out.split(': ')[1]!;

    // The fake capture has no gaps and passes by itself: the first human gate is the requirements.
    let run = await settled(runId);
    expect(run).toMatchObject({ status: 'awaiting_gate', currentPhase: { id: 'requirements' } });
    expect((await telar('runs')).out).toMatch(/login.*demo.*Requisitos.*⏸ espera.*fase Requisitos/);
    expect((await telar('request-changes', runId, '--note', 'Falta el cierre de sesión')).code).toBe(0);
    run = await settled(runId);
    expect(run.currentPhase.id).toBe('requirements');

    for (let i = 0; run.status === 'awaiting_gate' && i < 20; i++) {
      expect(await telar('approve', runId, '--note', 'ok')).toMatchObject({ code: 0, err: '' });
      run = await settled(runId);
    }
    expect(run.status).toBe('done');
    expect((await telar('runs')).out).toContain('✓ terminado');
    expect((await telar('approve', runId)).code).toBe(1);
  }, 120_000);

  it('asks which repo when the run id is in two of them', async () => {
    await start();
    for (const name of ['uno', 'dos']) {
      await telar('repos', 'add', await box.repo(name));
      await telar('run', 'mini', '--repo', name, '--input', 'slug=login', '--description', 'Entrar con la cuenta de Google');
    }
    const { runId } = (await runs())[0]!;
    await until(async () => (await runs()).every((r) => r.status === 'awaiting_gate'));
    expect((await telar('approve', runId)).err).toContain('--repo');
    expect((await telar('approve', runId, '--repo', 'dos')).code).toBe(0);
  });

  it('opens the browser with the token in the fragment only', async () => {
    const { info } = await start();
    expect((await telar('open')).out).not.toContain(info.token);
    expect(opened).toEqual([`http://127.0.0.1:${info.port}/#token=${info.token}`]);
  });

  it('does not stop a busy server without --force, and lets go of the connection', async () => {
    const { wsClients } = await start(new HeldRuntime());
    await telar('repos', 'add', await box.repo('demo'));
    await telar('run', 'mini', '--repo', 'demo', '--input', 'slug=login', '--description', 'Entrar con la cuenta de Google');
    expect((await telar('stop')).err).toContain('--force');
    await until(() => wsClients() === 0); // an open socket would keep the CLI process alive
  });

  it('refuses to start a second server', async () => {
    await start();
    expect((await telar('serve')).err).toContain('ya está en marcha');
    expect((await telar('repos', 'add', join(box.dir, 'nope'))).err).toContain('No existe');
  });
});
