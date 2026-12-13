import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findServer, type ServerInfo } from '../server/server-file.js';

export interface LaunchOptions {
  home: string;
  /** Path of `telar.cjs`. */
  script: string;
  /** Node executable; the extension host is Electron, so it uses the one on PATH. */
  node: string;
  port?: number;
}

const TIMEOUT_MS = 15_000;

/** Starts `telar serve` as an independent process and waits until it answers. */
export async function launchServer({ home, script, node, port }: LaunchOptions): Promise<ServerInfo> {
  const logs = join(home, 'logs');
  mkdirSync(logs, { recursive: true });
  const outFile = join(logs, 'serve.out');
  const out = openSync(outFile, 'w');
  let exit: string | undefined;
  const child = spawn(node, [script, 'serve', ...(port === undefined ? [] : ['--port', String(port)])], {
    detached: true,
    stdio: ['ignore', out, out],
    windowsHide: true,
    cwd: home, // never keep the caller's folder busy
    env: { ...process.env, TELAR_HOME: home },
  });
  closeSync(out);
  child.on('error', (e) => (exit = `No se pudo ejecutar «${node}»: ${e.message}`));
  child.on('exit', () => (exit ??= readFileSync(outFile, 'utf8').trim() || 'El servidor se ha cerrado al arrancar.'));

  const deadline = Date.now() + TIMEOUT_MS;
  while (exit === undefined && Date.now() < deadline) {
    const info = await findServer(home);
    if (info) {
      child.unref();
      return info;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.unref();
  throw new Error(exit ?? `Telar no responde tras ${TIMEOUT_MS / 1000} s. Mira ${outFile}`);
}
