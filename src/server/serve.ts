import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { ClaudeCliRuntime, type AgentRuntime } from '../core/index.js';
import { loadConfig, type TelarConfig } from '../host/config.js';
import { forwardingEditorPort, remoteEditorPort, type EditorPort } from '../host/editor-port.js';
import { formatEvent } from '../host/event-log.js';
import { createHandlers } from '../host/handlers.js';
import { RepoHub, type AssetsRoot } from '../host/repo-hub.js';
import { RunQueue } from '../host/run-queue.js';
import type { RpcHandlers, RpcRequest, ServerToClient } from '../shared/protocol.js';
import { PROTOCOL } from '../shared/constants.js';
import { hasToken, isLocalRequest, SUBPROTOCOL } from './auth.js';
import { DemoRuntime } from './demo-runtime.js';
import { createLog, stamp } from './log.js';
import { findServer, readServerFile, removeServerFile, writeServerFile, type ServerInfo } from './server-file.js';
import { serveStatic } from './static.js';

export interface ServeOptions {
  home: string;
  assets: AssetsRoot;
  /** Overrides the configured port; 0 picks a free one. */
  port?: number;
  /** Overrides the configured runtime (tests). */
  runtime?: AgentRuntime;
  console?: boolean;
  /** A client asked to stop the server (it has already been told yes). */
  onShutdown?(): void;
}

export interface TelarServer {
  info: ServerInfo;
  queue: RunQueue;
  hub: RepoHub;
  /** Connected clients. */
  wsClients(): number;
  close(): Promise<void>;
}

/** An expected reason not to start, with a message for the user. */
export class ServeError extends Error {}

export async function startServer(o: ServeOptions): Promise<TelarServer> {
  const running = await findServer(o.home);
  if (running) throw alreadyRunning(running);
  const leftover = await readServerFile(o.home); // from a server that died without cleaning up
  const config = await loadConfig(o.home);
  const log = createLog(o.home, o.console ?? false);
  const clients = new Set<(m: ServerToClient) => void>();
  const broadcast = (m: ServerToClient) => clients.forEach((send) => send(m));

  const say = (repoId: string, line: string) => {
    log.line(line);
    broadcast({ kind: 'log', repoId, line });
  };

  const hub = new RepoHub({
    home: o.home,
    repos: config.repos,
    assets: o.assets,
    testRuntime: new DemoRuntime(),
    runtime: o.runtime ?? createRuntime(config),
    onChange: (repoId) => broadcast({ kind: 'event', type: 'runsChanged', repoId }),
    onEvent: (repoId, runId, event) => {
      const line = formatEvent(repoId, runId, event);
      if (line) say(repoId, line);
    },
    onProblem: (repoId, problem) => say(repoId, stamp(`${repoId}  ⚠ workflow ignorado: ${problem}`)),
  });
  const queue = new RunQueue({
    max: config.maxConcurrentRuns,
    execute: async ({ repoId, runId }) => {
      await (await hub.get(repoId)).engine.step(runId);
    },
    onChange: ({ repoId }) => hub.changed(repoId),
    onError: ({ repoId, runId }, e) => say(repoId, stamp(`${repoId} · ${runId}  ✕ ${e.message}`)),
  });

  const token = randomBytes(32).toString('hex');
  const http = createServer((req, res) => {
    void onRequest(req, res).catch(() => void res.destroy());
  });
  const port = () => (http.address() as AddressInfo).port;

  const onRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const reply = (status: number, body: unknown) => void res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
    if (!isLocalRequest(req, port())) return reply(403, { error: 'Origen no permitido' });
    const path = (req.url ?? '/').split('?')[0]!;
    if (req.method === 'GET' && (await serveStatic(path, join(o.assets, 'dist', 'webview'), port(), res))) return;
    if (!hasToken(req, token)) return reply(401, { error: 'Token ausente o incorrecto' });
    if (req.method === 'GET' && path === '/api/status') return reply(200, { app: 'telar', protocol: PROTOCOL, pid: process.pid, ...queue.counts() });
    reply(404, { error: 'No encontrado' });
  };

  /** Editors of the connected extensions, last attached first: that one opens the files of its repo. */
  const editors: { repoId: string; port: EditorPort }[] = [];
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024, handleProtocols: () => SUBPROTOCOL });
  http.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    if (!isLocalRequest(req, port())) return refuse(socket, '403 Forbidden');
    if (!hasToken(req, token)) return refuse(socket, '401 Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws));
  });

  const onConnection = (ws: WebSocket): void => {
    const send = (m: ServerToClient) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
    };
    const editor = remoteEditorPort((action) => send({ kind: 'editor', ...action }));
    const detach = () => {
      const index = editors.findIndex((e) => e.port === editor);
      if (index >= 0) editors.splice(index, 1);
    };
    const handlers = createHandlers({
      hub,
      queue,
      editor,
      attachEditor: (repoId) => {
        detach();
        editors.unshift({ repoId, port: editor });
      },
      openerFor: (repoId) => {
        if (editors.some((e) => e.port === editor)) return editor; // an extension (and its panel) uses its own
        const other = editors.find((e) => e.repoId === repoId);
        return other ? forwardingEditorPort(editor, other.port) : editor;
      },
      config: { weeklyBudgetEur: config.weeklyBudgetEur || undefined, editorUrl: config.editorUrl },
      shutdown: () => void setTimeout(() => o.onShutdown?.(), 50), // let the answer out first
    });
    clients.add(send);
    ws.on('close', () => {
      clients.delete(send);
      detach();
    });
    ws.on('error', () => ws.terminate());
    ws.on('message', (data) => void answer(handlers, String(data), send));
    send({ kind: 'welcome', protocol: PROTOCOL });
  };

  try {
    await listen(http, o.port ?? config.port);
  } catch (e) {
    log.close();
    throw e;
  }
  const info: ServerInfo = { pid: process.pid, port: port(), token, startedAt: new Date().toISOString() };
  if (leftover) removeServerFile(o.home, leftover.token);
  try {
    await writeServerFile(o.home, info);
  } catch (e) {
    // Another server started at the same time on a different port.
    http.close();
    log.close();
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    const winner = await findServer(o.home);
    throw winner ? alreadyRunning(winner) : new ServeError('Otro servidor de Telar está arrancando. Vuelve a intentarlo.');
  }
  log.line(stamp(`Telar escuchando en http://127.0.0.1:${info.port} (pid ${info.pid}, runtime ${o.runtime ? 'inyectado' : config.runtime})`));

  await resumeInterrupted(hub, queue, (text) => log.line(stamp(text)));

  return {
    info,
    queue,
    hub,
    wsClients: () => clients.size,
    close: async () => {
      removeServerFile(o.home, token);
      queue.stop();
      hub.close();
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((done) => {
        http.close(() => done());
        http.closeAllConnections();
      });
      log.close();
    },
  };
}

/** Runs left `running` by the previous server go back to the queue, oldest first. */
async function resumeInterrupted(hub: RepoHub, queue: RunQueue, log: (text: string) => void): Promise<void> {
  const found: { repoId: string; runId: string; createdAt: string }[] = [];
  for (const repo of await hub.list()) {
    try {
      const runs = await hub.runs(repo.id, (runId, e) => log(`${repo.id} · ${runId}  ⚠ run ilegible: ${e.message}`));
      for (const r of runs) if (r.status === 'running') found.push({ repoId: repo.id, runId: r.runId, createdAt: r.createdAt });
    } catch (e) {
      log(`${repo.id}  ⚠ repo no disponible: ${(e as Error).message}`);
    }
  }
  found.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const { repoId, runId } of found) {
    log(`${repoId} · ${runId}  ↻ reanudado (se quedó a medias)`);
    queue.enqueue({ repoId, runId });
  }
}

async function answer(handlers: RpcHandlers, text: string, send: (m: ServerToClient) => void): Promise<void> {
  let request: RpcRequest;
  try {
    request = JSON.parse(text) as RpcRequest;
    if (request?.kind !== 'request') return;
  } catch {
    return;
  }
  const { id, method, params } = request;
  try {
    if (!Object.hasOwn(handlers, method)) throw new Error(`Método desconocido: ${method}`);
    const handler = handlers[method] as (p: unknown) => Promise<unknown>;
    send({ kind: 'response', id, result: await handler(params ?? {}) });
  } catch (e) {
    send({ kind: 'response', id, error: (e as Error).message });
  }
}

function createRuntime(config: TelarConfig): AgentRuntime {
  return config.runtime === 'fake' ? new DemoRuntime() : new ClaudeCliRuntime({ claudePath: config.claudePath, eurPerUsd: config.eurPerUsd });
}

function listen(http: ReturnType<typeof createServer>, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    http.once('error', (e: NodeJS.ErrnoException) => {
      // Windows answers EACCES for ports reserved by the system (Hyper-V).
      const taken = e.code === 'EADDRINUSE' || e.code === 'EACCES';
      reject(taken ? new ServeError(`El puerto ${port} está ocupado o reservado. Prueba con otro: telar serve --port ${port + 1}`) : e);
    });
    http.listen(port, '127.0.0.1', resolve);
  });
}

function refuse(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

const alreadyRunning = (info: ServerInfo) => new ServeError(`Telar ya está en marcha en http://127.0.0.1:${info.port} (pid ${info.pid}).`);
