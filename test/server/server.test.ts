import { readdir, readFile, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { TelarClient, type ServerPush } from '../../src/client/telar-client.js';
import { FakeRuntime, type AgentRuntime } from '../../src/core/index.js';
import { findServer } from '../../src/server/server-file.js';
import { startServer, type TelarServer } from '../../src/server/serve.js';
import { ASSETS, HeldRuntime, Sandbox, until } from '../helpers.js';

let box: Sandbox;
let servers: TelarServer[];
let clients: TelarClient[];

beforeEach(async () => {
  box = await Sandbox.create();
  servers = [];
  clients = [];
});

afterEach(async () => {
  clients.forEach((c) => c.close());
  await Promise.all(servers.map((s) => s.close()));
  await box.remove();
});

async function start(runtime: AgentRuntime = new FakeRuntime()): Promise<TelarServer> {
  const server = await startServer({ home: box.home, assets: ASSETS, port: 0, runtime });
  servers.push(server);
  return server;
}

async function connect(push?: (m: ServerPush) => void): Promise<TelarClient> {
  const client = await TelarClient.connect(box.home, { push });
  clients.push(client);
  return client;
}

const description = 'Entrar con la cuenta de Google';
const newRun = (c: TelarClient, repoId: string, slug: string) => c.call('newRun', { repoId, workflowId: 'mini', input: { slug }, description });
const statusOf = async (c: TelarClient, runId: string) => (await c.call('listRuns', {})).find((r) => r.runId === runId)?.status;

/** HTTP status of a WebSocket handshake; 101 when accepted. */
function handshake(port: number, protocols: string[], headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, protocols, { headers });
    ws.on('open', () => {
      ws.close();
      resolve(101);
    });
    ws.on('unexpected-response', (req, res) => {
      req.destroy();
      resolve(res.statusCode!);
    });
    ws.on('error', () => undefined);
  });
}

function get(port: number, path: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
      res.resume();
      resolve(res.statusCode!);
    });
    req.on('error', reject).end();
  });
}

describe('access', () => {
  it('requires the token on WebSocket and on every non-static request', async () => {
    const { port, token } = (await start()).info;
    expect(await handshake(port, [])).toBe(401);
    expect(await handshake(port, ['telar'])).toBe(401);
    expect(await handshake(port, ['telar', 'a'.repeat(64)])).toBe(401);
    expect(await handshake(port, ['telar', token])).toBe(101);
    expect(await get(port, '/api/status')).toBe(401);
    expect(await get(port, '/server.json')).toBe(401);
    expect(await get(port, '/api/status', { authorization: `Bearer ${token}` })).toBe(200);
    expect(await get(port, '/')).toBe(200);
  });

  it('rejects foreign origins and hosts even with the token', async () => {
    const { port, token } = (await start()).info;
    const from = (origin: string) => handshake(port, ['telar', token], { origin });
    expect(await from('https://evil.example')).toBe(403);
    expect(await from(`http://127.0.0.1:${port + 1}`)).toBe(403);
    expect(await from('vscode-webview://abc')).toBe(403);
    expect(await from(`http://127.0.0.1:${port}`)).toBe(101);
    expect(await from(`http://localhost:${port}`)).toBe(101);
    expect(await handshake(port, ['telar', token], { host: `evil.example:${port}` })).toBe(403);
    expect(await get(port, '/', { host: `evil.example:${port}` })).toBe(403);
  });
});

describe('life cycle', () => {
  it('allows one server per home and replaces the file of a dead one', async () => {
    const first = await start();
    await expect(start()).rejects.toThrow('ya está en marcha');
    await first.close();
    expect(await findServer(box.home)).toBeUndefined();
    // A live PID (ours) that is not Telar: reused by the system after a crash.
    await writeFile(join(box.home, 'server.json'), JSON.stringify({ pid: process.pid, port: 1, token: 'x', startedAt: '' }));
    const second = await start();
    expect((await findServer(box.home))?.token).toBe(second.info.token);
  });

  it('explains a busy port', async () => {
    const { port } = (await start()).info;
    await expect(startServer({ home: join(box.dir, 'otro'), assets: ASSETS, port })).rejects.toThrow(`El puerto ${port} está ocupado`);
  });

  it('resumes on start the runs that were executing or queued, and logs it', async () => {
    const before = await start(new HeldRuntime());
    const c = await connect();
    const repo = await c.call('addRepo', { path: await box.repo('uno') });
    const ids = [await newRun(c, repo.id, 'primero'), await newRun(c, repo.id, 'segundo')];
    await before.close(); // its agents never answer: like a killed process

    await start();
    const c2 = await connect();
    for (const id of ids) await until(async () => (await statusOf(c2, id)) === 'awaiting_gate');
    const [file] = (await readdir(join(box.home, 'logs'))).filter((f) => f.startsWith('telar-'));
    const log = await readFile(join(box.home, 'logs', file!), 'utf8');
    for (const id of ids) expect(log).toContain(`uno · ${id}  ↻ reanudado`);
  });
});

describe('RPC and events', () => {
  it('answers calls, reports errors and pushes changes to every client', async () => {
    await start();
    const pushed: ServerPush[] = [];
    const a = await connect();
    await connect((m) => pushed.push(m));
    const repo = await a.call('addRepo', { path: await box.repo('uno') });
    await expect(a.call('listRuns', { repoId: 'nope' })).rejects.toThrow('nope');
    await expect(a.call('toString' as 'listRepos')).rejects.toThrow('desconocido');
    await newRun(a, repo.id, 'login');
    await until(() => pushed.some((m) => m.kind === 'event' && m.type === 'runsChanged' && m.repoId === 'uno'));
    await until(() => pushed.some((m) => m.kind === 'log' && m.line.includes('agente')));
  });

  it('pushes an event when someone else writes a state.json', async () => {
    await start();
    const pushed: ServerPush[] = [];
    const c = await connect((m) => pushed.push(m));
    const repo = await c.call('addRepo', { path: await box.repo('uno') });
    const runId = await newRun(c, repo.id, 'login');
    await until(async () => (await statusOf(c, runId)) === 'awaiting_gate');
    await new Promise((r) => setTimeout(r, 300)); // let our own events drain
    pushed.length = 0;
    const file = join(repo.path, '.telar', 'runs', runId, 'state.json');
    await writeFile(file, (await readFile(file, 'utf8')).replace('"title": "login"', '"title": "editado"'));
    await until(() => pushed.some((m) => m.kind === 'event'));
    expect((await c.call('listRuns', {}))[0]!.title).toBe('editado');
  });

  it('sends editor actions only to the client that asked', async () => {
    await start();
    const mine: ServerPush[] = [];
    const others: ServerPush[] = [];
    const a = await connect((m) => mine.push(m));
    await connect((m) => others.push(m));
    const repo = await a.call('addRepo', { path: await box.repo('uno') });
    await a.call('openFile', { repoId: repo.id, path: 'package.json' });
    await until(() => mine.some((m) => m.kind === 'editor' && m.action === 'openFile'));
    expect(others.filter((m) => m.kind === 'editor')).toEqual([]);
  });

  it('opens files in the extension attached to the repo when the client has no editor', async () => {
    await start();
    const pushes = { web: [] as ServerPush[], one: [] as ServerPush[], two: [] as ServerPush[] };
    const web = await connect((m) => pushes.web.push(m));
    const [uno, dos] = [await web.call('addRepo', { path: await box.repo('uno') }), await web.call('addRepo', { path: await box.repo('dos') })];
    const one = await connect((m) => pushes.one.push(m));
    await one.call('attachEditor', { repoId: uno.id });
    const opened = (who: keyof typeof pushes) => pushes[who].filter((m) => m.kind === 'editor' && m.action === 'openFile').length;
    const open = (c: TelarClient, repoId: string) => c.call('openFile', { repoId, path: 'package.json' });

    await open(web, uno.id);
    await until(() => opened('one') === 1);
    await until(() => pushes.web.some((m) => m.kind === 'editor' && m.action === 'notify')); // told where it went
    expect(opened('web')).toBe(0);
    await open(web, dos.id); // nobody has this repo open
    await until(() => opened('web') === 1);
    await open(one, dos.id); // an editor always opens its own requests
    await until(() => opened('one') === 2);

    one.close();
    await until(async () => {
      await open(web, uno.id);
      return opened('web') === 2;
    });
  });

  it('queues the second run of a repo until the first one stops', async () => {
    const runtime = new HeldRuntime();
    await start(runtime);
    const c = await connect();
    const repo = await c.call('addRepo', { path: await box.repo('uno') });
    const first = await newRun(c, repo.id, 'primero');
    const second = await newRun(c, repo.id, 'segundo');
    await until(() => runtime.started.length === 1);
    expect([await statusOf(c, first), await statusOf(c, second)]).toEqual(['running', 'queued']);
    await expect(c.call('removeRepo', { repoId: repo.id })).rejects.toThrow('en cola');
    await expect(c.call('shutdown', {})).rejects.toThrow('--force');
    runtime.release();
    await until(async () => (await statusOf(c, second)) === 'awaiting_gate');
    expect(runtime.started).toEqual([first, second]);
  });
});
