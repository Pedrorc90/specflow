import WebSocket from 'ws';
import { SUBPROTOCOL } from '../server/auth.js';
import { findServer, type ServerInfo } from '../server/server-file.js';
import type { RpcMethod, RpcMethods, ServerToClient } from '../shared/protocol.js';
import { PROTOCOL } from '../shared/constants.js';

export class ServerNotRunning extends Error {
  constructor() {
    super('Telar no está arrancado. Arráncalo con: telar serve --detach');
  }
}

export type ServerPush = Exclude<ServerToClient, { kind: 'response' } | { kind: 'welcome' }>;

type CallArgs<M extends RpcMethod> = RpcMethods[M]['params'] extends void ? [] : [RpcMethods[M]['params']];

/** Node client of the Telar server (CLI and extension host). */
export class TelarClient {
  private readonly pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  private nextId = 1;

  private constructor(
    private readonly ws: WebSocket,
    readonly server: ServerInfo,
    onPush?: (m: ServerPush) => void,
    onClose?: () => void,
  ) {
    ws.on('message', (data) => {
      const m = JSON.parse(String(data)) as ServerToClient;
      if (m.kind === 'response') {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error !== undefined) p?.reject(new Error(m.error));
        else p?.resolve(m.result);
      } else if (m.kind !== 'welcome') onPush?.(m);
    });
    ws.on('close', () => {
      for (const p of this.pending.values()) p.reject(new Error('Se ha perdido la conexión con Telar.'));
      this.pending.clear();
      onClose?.();
    });
  }

  /** Connects to the server registered in `home`; throws ServerNotRunning when there is none. */
  static async connect(home: string, on: { push?(m: ServerPush): void; close?(): void } = {}): Promise<TelarClient> {
    const server = await findServer(home);
    if (!server) throw new ServerNotRunning();
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`, [SUBPROTOCOL, server.token], { maxPayload: 64 * 1024 * 1024 });
    const welcome = await new Promise<ServerToClient>((resolve, reject) => {
      ws.once('message', (data) => resolve(JSON.parse(String(data)) as ServerToClient));
      ws.once('error', reject);
      ws.once('close', () => reject(new Error('Telar ha cerrado la conexión.')));
    });
    ws.on('error', () => ws.terminate());
    if (welcome.kind !== 'welcome' || welcome.protocol !== PROTOCOL) {
      ws.terminate();
      throw new Error('El servidor de Telar es de otra versión. Reinícialo: telar stop && telar serve --detach');
    }
    return new TelarClient(ws, server, on.push, on.close);
  }

  call<M extends RpcMethod>(method: M, ...args: CallArgs<M>): Promise<RpcMethods[M]['result']> {
    if (this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Se ha perdido la conexión con Telar.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.ws.send(JSON.stringify({ kind: 'request', id, method, params: args[0] }));
    });
  }

  close(): void {
    this.ws.close();
  }
}
