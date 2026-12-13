import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket as Peer } from 'ws';
import type { RpcRequest, ServerToClient } from '../../src/shared/protocol';
import { createRpc, webSocketTransport, type HostMessage } from '../../src/webview/transport';

const until = async (probe: () => unknown) => {
  for (let i = 0; i < 250; i++) {
    if (probe()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out waiting for: ${probe}`);
};

/** Stands in for `telar serve`: one valid token, answers decided by each test. */
class TestServer {
  readonly peers: Peer[] = [];
  readonly requests: RpcRequest[] = [];
  token = 'good';
  private http = createServer();
  port = 0;
  answer: (r: RpcRequest) => Partial<{ result: unknown; error: string }> | undefined = () => ({ result: null });

  async start(): Promise<void> {
    this.http = createServer();
    const wss = new WebSocketServer({ noServer: true, handleProtocols: () => 'telar' });
    this.http.on('upgrade', (req, socket, head) => {
      if (req.headers['sec-websocket-protocol']?.replace(/\s/g, '') !== `telar,${this.token}`) return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      wss.handleUpgrade(req, socket, head, (ws) => {
        this.peers.push(ws);
        this.push({ kind: 'welcome', protocol: 1 });
        ws.on('message', (data) => {
          const r = JSON.parse(String(data)) as RpcRequest;
          this.requests.push(r);
          const a = this.answer(r);
          if (a) this.push({ kind: 'response', id: r.id, ...a });
        });
      });
    });
    await new Promise<void>((r) => this.http.listen(this.port, '127.0.0.1', r));
    this.port = (this.http.address() as AddressInfo).port;
  }

  push(m: ServerToClient): void {
    this.peers.at(-1)!.send(JSON.stringify(m));
  }

  async stop(): Promise<void> {
    for (const p of this.peers.splice(0)) p.terminate();
    await new Promise((r) => this.http.close(r));
  }
}

let server: TestServer;
let transport: ReturnType<typeof webSocketTransport>;

function connect(token = 'good') {
  transport = webSocketTransport(`ws://127.0.0.1:${server.port}`, token, 30);
  const rpc = createRpc(transport);
  const messages: HostMessage[] = [];
  const online: boolean[] = [];
  rpc.onHostMessage((m) => messages.push(m));
  rpc.onOnline((o) => online.push(o));
  return { ...rpc, messages, online };
}

beforeEach(async () => {
  server = new TestServer();
  await server.start();
});

afterEach(async () => {
  transport.close();
  await server.stop();
});

describe('webSocketTransport', () => {
  it('sends the calls made before the connection is up and matches answers out of order', async () => {
    const held: RpcRequest[] = [];
    server.answer = (r) => void held.push(r);
    const { call } = connect();
    const repos = call('listRepos');
    const run = call('getRun', { repoId: 'a', runId: 'r' });
    await until(() => held.length === 2);
    expect(held[1]).toMatchObject({ method: 'getRun', params: { repoId: 'a', runId: 'r' } });
    server.push({ kind: 'response', id: held[1]!.id, error: 'no existe' });
    server.push({ kind: 'response', id: held[0]!.id, result: [] });
    await expect(run).rejects.toThrow('no existe');
    expect(await repos).toEqual([]);
  });

  it('delivers pushed messages, not the welcome', async () => {
    const { call, messages } = connect();
    await call('listRepos');
    server.push({ kind: 'event', type: 'runsChanged', repoId: 'a' });
    server.push({ kind: 'editor', action: 'notify', level: 'info', text: 'hola' });
    await until(() => messages.length === 2);
    expect(messages.map((m) => m.kind)).toEqual(['event', 'editor']);
  });

  it('fails the calls in flight when the link drops, reconnects and asks every screen to reload', async () => {
    const { call, messages, online } = connect();
    await call('listRepos');
    server.answer = () => undefined;
    const lost = call('listRepos');
    lost.catch(() => undefined);
    await until(() => server.requests.length === 2);
    await server.stop();
    await expect(lost).rejects.toThrow('Sin conexión');
    await expect(call('listRepos')).rejects.toThrow('Sin conexión');
    server.answer = () => ({ result: ['back'] });
    await server.start();
    await until(() => online.at(-1) === true && online.includes(false));
    expect(await call('listRepos')).toEqual(['back']);
    expect(messages).toContainEqual({ kind: 'event', type: 'runsChanged', repoId: '' });
  });

  it('reports being offline when the token is not valid (the server was restarted)', async () => {
    const { call, online } = connect('old');
    await expect(call('listRepos')).rejects.toThrow('Sin conexión');
    expect(online).toContain(false);
    expect(online).not.toContain(true);
  });
});
