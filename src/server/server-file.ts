import { rmSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Where a running server can be reached. The token grants full control: it is only written here. */
export interface ServerInfo {
  pid: number;
  port: number;
  token: string;
  startedAt: string;
}

const serverFile = (home: string) => join(home, 'server.json');

export async function readServerFile(home: string): Promise<ServerInfo | undefined> {
  try {
    return JSON.parse(await readFile(serverFile(home), 'utf8')) as ServerInfo;
  } catch {
    return undefined;
  }
}

/** Fails with EEXIST if another server registered first. On Windows 0600 has no effect: the profile's ACL protects it. */
export async function writeServerFile(home: string, info: ServerInfo): Promise<void> {
  await mkdir(home, { recursive: true });
  await writeFile(serverFile(home), JSON.stringify(info, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
}

/** Synchronous so it also works while the process is exiting. Only removes the registration with that token. */
export function removeServerFile(home: string, token: string): void {
  try {
    if ((JSON.parse(readFileSync(serverFile(home), 'utf8')) as ServerInfo).token === token) rmSync(serverFile(home));
  } catch {
    // already gone
  }
}

/**
 * The server that is really running, if any. A live PID is not enough (Windows reuses them): it has to
 * answer as Telar with that token.
 */
export async function findServer(home: string): Promise<ServerInfo | undefined> {
  const info = await readServerFile(home);
  return info && isAlive(info.pid) && (await responds(info)) ? info : undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function responds(info: ServerInfo): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/api/status`, {
      headers: { authorization: `Bearer ${info.token}` },
      signal: AbortSignal.timeout(5000),
    });
    return res.ok && ((await res.json()) as { app?: string }).app === 'telar';
  } catch {
    return false;
  }
}
