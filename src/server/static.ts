import { readFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';

const PAGE = `<!DOCTYPE html>
<html lang="es" data-host="web">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Telar</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%237aa2ff' stroke-width='2.4'%3E%3Cpath d='M4 6h16M4 12h10M4 18h6'/%3E%3C/svg%3E" />
  <link rel="stylesheet" href="/main.css" />
</head>
<body>
  <div id="root"></div>
  <script type="module" src="/main.js"></script>
</body>
</html>
`;

const csp = (port: number) =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'", // Mermaid and React inline styles
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ws://127.0.0.1:${port} ws://localhost:${port}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

/** Fixed list of files: nothing from the URL ever reaches the file system. */
const FILES: Record<string, string> = {
  '/main.js': 'text/javascript; charset=utf-8',
  '/main.css': 'text/css; charset=utf-8',
};

/** Serves the UI's static files (no token: they hold no data). False when the path is not one of them. */
export async function serveStatic(path: string, webRoot: string, port: number, res: ServerResponse): Promise<boolean> {
  const headers = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-cache' };
  if (path === '/') {
    res.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp(port) }).end(PAGE);
    return true;
  }
  const type = FILES[path];
  const body = type && (await readFile(join(webRoot, path)).catch(() => undefined));
  if (!body) return false;
  res.writeHead(200, { ...headers, 'content-type': type }).end(body);
  return true;
}
