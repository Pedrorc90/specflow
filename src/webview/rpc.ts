import type { HostToWebview, RpcMethod, RpcMethods } from '../shared/protocol';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const vscode = acquireVsCodeApi();
const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
const listeners = new Set<(m: HostToWebview) => void>();
let nextId = 1;

window.addEventListener('message', (e: MessageEvent<HostToWebview>) => {
  const m = e.data;
  if (m.kind === 'response') {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.error !== undefined) p?.reject(new Error(m.error));
    else p?.resolve(m.result);
    return;
  }
  listeners.forEach((l) => l(m));
});

export function call<M extends RpcMethod>(method: M, ...params: RpcMethods[M]['params'] extends void ? [] : [RpcMethods[M]['params']]): Promise<RpcMethods[M]['result']> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    vscode.postMessage({ kind: 'request', id, method, params: params[0] });
  });
}

export function onHostMessage(listener: (m: HostToWebview) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function signalReady(): void {
  vscode.postMessage({ kind: 'ready' });
}
