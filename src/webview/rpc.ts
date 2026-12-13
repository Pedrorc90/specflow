import { takeToken } from './session';
import { createRpc, postMessageTransport, webSocketTransport, type Transport } from './transport';

/** Running in a browser tab served by `telar serve`, not in a VS Code webview. */
export const isWeb = !('acquireVsCodeApi' in window);
const token = isWeb ? takeToken() : undefined;
/** The browser tab has no token: it was not opened with `telar open`. */
export const missingToken = isWeb && !token;

function pickTransport(): Transport {
  if (!isWeb) return postMessageTransport();
  if (token) return webSocketTransport(`ws://${window.location.host}`, token);
  return { send: () => undefined, ready: () => undefined, connect: () => undefined }; // nothing to talk to
}

const rpc = createRpc(pickTransport());

export const { call, onHostMessage, onOnline, signalReady } = rpc;
