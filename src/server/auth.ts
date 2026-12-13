import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/** WebSocket subprotocol clients speak; the token travels as a second one because browsers cannot set headers. */
export const SUBPROTOCOL = 'telar';

const LOOPBACK = ['127.0.0.1', 'localhost'];

/**
 * `Host` must be loopback (DNS rebinding) and `Origin`, which browsers always send cross-site, must be our
 * own page. Node clients (CLI, extension host) send no Origin.
 */
export function isLocalRequest(req: IncomingMessage, port: number): boolean {
  const { host, origin } = req.headers;
  if (!LOOPBACK.some((h) => host === `${h}:${port}`)) return false;
  return origin === undefined || LOOPBACK.some((h) => origin === `http://${h}:${port}`);
}

export function hasToken(req: IncomingMessage, token: string): boolean {
  const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
  const protocols = (req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
  return [bearer, protocols[0] === SUBPROTOCOL ? protocols[1] : undefined].some((given) => given !== undefined && equal(given, token));
}

function equal(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}
