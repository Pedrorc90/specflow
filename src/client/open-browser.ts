import { spawn } from 'node:child_process';

/** Without a shell, so the URL is never interpreted. */
export function openInBrowser(url: string): void {
  const [file, args] =
    process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(file as string, args as string[], { detached: true, stdio: 'ignore' }).on('error', () => undefined).unref();
}
