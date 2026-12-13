import { readFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';

/** The web UI arrives with H7b; until then the page only says the server is up. */
const PLACEHOLDER = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Telar</title>
  <style>body { font: 15px/1.5 system-ui, sans-serif; background: #1e1f22; color: #cfd2d8; display: grid; place-content: center; height: 100vh; margin: 0 } code { color: #7aa2ff }</style>
</head>
<body>
  <main>
    <h1>Telar está en marcha</h1>
    <p>La interfaz web llega en H7b. Mientras tanto: <code>telar runs</code> o el panel de VS Code.</p>
  </main>
</body>
</html>
`;

/** Fixed list of files: nothing from the URL ever reaches the file system. */
const FILES: Record<string, string> = {
  '/main.js': 'text/javascript; charset=utf-8',
  '/main.css': 'text/css; charset=utf-8',
};

/** Serves the UI's static files (no token: they hold no data). False when the path is not one of them. */
export async function serveStatic(path: string, webRoot: string, res: ServerResponse): Promise<boolean> {
  const headers = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-cache' };
  if (path === '/') {
    const csp = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'";
    res.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp }).end(PLACEHOLDER);
    return true;
  }
  const type = FILES[path];
  const body = type && (await readFile(join(webRoot, path)).catch(() => undefined));
  if (!body) return false;
  res.writeHead(200, { ...headers, 'content-type': type }).end(body);
  return true;
}
