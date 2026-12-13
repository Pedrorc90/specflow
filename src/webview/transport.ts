import type { RpcMethod, RpcMethods, RpcRequest, ServerToClient } from '../shared/protocol';

/** What the UI receives besides the answers to its calls. */
export type HostMessage = Exclude<ServerToClient, { kind: 'response' } | { kind: 'welcome' }> | { kind: 'navigate'; route: string };

type Incoming = ServerToClient | { kind: 'navigate'; route: string };

/** How the UI reaches the server: through the extension (webview) or directly (browser). */
export interface Transport {
  send(message: RpcRequest): void;
  /** The UI is mounted and can be navigated. */
  ready(): void;
  /** Single consumer. `online(false)`: the link is down and the calls in flight are lost. */
  connect(on: { message(m: Incoming): void; online(online: boolean): void }): void;
}

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

export function postMessageTransport(): Transport {
  const vscode = acquireVsCodeApi();
  return {
    send: (m) => vscode.postMessage(m),
    ready: () => vscode.postMessage({ kind: 'ready' }),
    connect: (on) => window.addEventListener('message', (e: MessageEvent<Incoming>) => on.message(e.data)),
  };
}

const RETRY_MS = 2000;

/** Reconnects by itself, but a restarted server has another token: then only `telar open` helps. */
export function webSocketTransport(url: string, token: string, retryMs = RETRY_MS): Transport & { close(): void } {
  let ws: WebSocket | undefined;
  let closed = false;
  const waiting: RpcRequest[] = []; // sent before the first connection is up
  let everOnline = false;

  return {
    send(m) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
      else if (!everOnline) waiting.push(m);
      else throw new Error('Sin conexión con Telar.');
    },
    ready: () => undefined,
    connect(on) {
      const open = () => {
        if (closed) return;
        const socket = new WebSocket(url, ['telar', token]); // subprotocols: browsers cannot send headers
        ws = socket;
        socket.onopen = () => {
          everOnline = true;
          for (const m of waiting.splice(0)) socket.send(JSON.stringify(m));
          on.online(true);
        };
        socket.onmessage = (e) => on.message(JSON.parse(String(e.data)) as Incoming);
        const down = () => {
          if (ws !== socket) return;
          ws = undefined;
          waiting.length = 0; // reported as failed
          on.online(false);
          setTimeout(open, retryMs);
        };
        // A refused handshake always errors, but not every implementation closes after it (Node does not).
        socket.onerror = down;
        socket.onclose = down;
      };
      open();
    },
    close() {
      closed = true;
      ws?.close();
    },
  };
}

export type CallArgs<M extends RpcMethod> = RpcMethods[M]['params'] extends void ? [] : [RpcMethods[M]['params']];

export interface Rpc {
  call<M extends RpcMethod>(method: M, ...params: CallArgs<M>): Promise<RpcMethods[M]['result']>;
  onHostMessage(listener: (m: HostMessage) => void): () => void;
  onOnline(listener: (online: boolean) => void): () => void;
  signalReady(): void;
}

/** Request/response matching on top of any transport. */
export function createRpc(transport: Transport): Rpc {
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  const listeners = new Set<(m: HostMessage) => void>();
  const onlineListeners = new Set<(online: boolean) => void>();
  let nextId = 1;
  let wasOffline = false;

  transport.connect({
    message(m) {
      if (m.kind === 'response') {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if (m.error !== undefined) p?.reject(new Error(m.error));
        else p?.resolve(m.result);
      } else if (m.kind !== 'welcome') listeners.forEach((l) => l(m));
    },
    online(online) {
      if (!online) {
        for (const p of pending.values()) p.reject(new Error('Sin conexión con Telar.'));
        pending.clear();
      }
      onlineListeners.forEach((l) => l(online));
      // Whatever changed meanwhile was not announced: make every screen reload.
      if (online && wasOffline) listeners.forEach((l) => l({ kind: 'event', type: 'runsChanged', repoId: '' }));
      wasOffline = !online;
    },
  });

  return {
    call: (method, ...params) => {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        transport.send({ kind: 'request', id, method, params: params[0] }); // throws → rejects
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      });
    },
    onHostMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onOnline(listener) {
      onlineListeners.add(listener);
      return () => onlineListeners.delete(listener);
    },
    signalReady: () => transport.ready(),
  };
}
