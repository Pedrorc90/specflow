import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { HostToWebview, RpcMethod, WebviewToHost } from '../shared/protocol.js';

export type CallServer = (method: RpcMethod, params: unknown) => Promise<unknown>;

/** Single webview panel hosting the React app; relays its RPC requests to the server and pushes change events. */
export class TelarPanel {
  private static current: TelarPanel | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private pendingRoute: string | undefined;
  private ready = false;

  /** Brings the panel to the front; false when there is none. */
  static reveal(): boolean {
    TelarPanel.current?.panel.reveal();
    return TelarPanel.current !== undefined;
  }

  static show(extensionUri: vscode.Uri, callServer: CallServer, onChanged: vscode.Event<string>): TelarPanel {
    if (TelarPanel.current) {
      TelarPanel.current.panel.reveal();
      return TelarPanel.current;
    }
    const panel = vscode.window.createWebviewPanel('telar', 'Telar', vscode.ViewColumn.One, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist', 'webview')],
    });
    TelarPanel.current = new TelarPanel(panel, extensionUri, callServer, onChanged);
    return TelarPanel.current;
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    private readonly callServer: CallServer,
    onChanged: vscode.Event<string>,
  ) {
    panel.webview.html = html(panel.webview, extensionUri);
    panel.onDidDispose(() => this.dispose(), null, this.disposables);
    panel.webview.onDidReceiveMessage((m: WebviewToHost | { kind: 'ready' }) => this.onMessage(m), null, this.disposables);
    onChanged((repoId) => this.post({ kind: 'event', type: 'runsChanged', repoId }), null, this.disposables);
  }

  navigate(route: string): void {
    if (this.ready) void this.post({ kind: 'navigate', route });
    else this.pendingRoute = route;
  }

  private async onMessage(message: WebviewToHost | { kind: 'ready' }): Promise<void> {
    if (message.kind === 'ready') {
      this.ready = true;
      if (this.pendingRoute) this.navigate(this.pendingRoute);
      this.pendingRoute = undefined;
      return;
    }
    try {
      await this.post({ kind: 'response', id: message.id, result: await this.callServer(message.method, message.params) });
    } catch (e) {
      await this.post({ kind: 'response', id: message.id, error: (e as Error).message });
    }
  }

  private post(message: HostToWebview): Thenable<boolean> {
    return this.panel.webview.postMessage(message);
  }

  private dispose(): void {
    TelarPanel.current = undefined;
    for (const d of this.disposables.splice(0)) d.dispose();
  }
}

function html(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const asset = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview', file));
  const nonce = randomBytes(16).toString('base64');
  const csp = [
    `default-src 'none'`,
    `img-src ${webview.cspSource} data:`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `font-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}'`,
  ].join('; ');
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${asset('main.css')}" />
  <title>Telar</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" nonce="${nonce}" src="${asset('main.js')}"></script>
</body>
</html>`;
}
