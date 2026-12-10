import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { HostToWebview, RpcMethods, WebviewToHost } from '../shared/protocol.js';

export type RpcHandlers = { [M in keyof RpcMethods]: (params: RpcMethods[M]['params']) => Promise<RpcMethods[M]['result']> };

/** Single webview panel hosting the React app; answers RPC requests and pushes change events. */
export class SpecflowPanel {
  private static current: SpecflowPanel | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private pendingRoute: string | undefined;
  private ready = false;

  static show(extensionUri: vscode.Uri, handlers: RpcHandlers, onChanged: vscode.Event<void>): SpecflowPanel {
    if (SpecflowPanel.current) {
      SpecflowPanel.current.panel.reveal();
      return SpecflowPanel.current;
    }
    const panel = vscode.window.createWebviewPanel('specflow', 'Specflow', vscode.ViewColumn.One, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist', 'webview')],
    });
    SpecflowPanel.current = new SpecflowPanel(panel, extensionUri, handlers, onChanged);
    return SpecflowPanel.current;
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    private readonly handlers: RpcHandlers,
    onChanged: vscode.Event<void>,
  ) {
    panel.webview.html = html(panel.webview, extensionUri);
    panel.onDidDispose(() => this.dispose(), null, this.disposables);
    panel.webview.onDidReceiveMessage((m: WebviewToHost | { kind: 'ready' }) => this.onMessage(m), null, this.disposables);
    onChanged(() => this.post({ kind: 'event', type: 'runsChanged' }), null, this.disposables);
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
    const handler = this.handlers[message.method] as ((p: unknown) => Promise<unknown>) | undefined;
    try {
      if (!handler) throw new Error(`Unknown method ${message.method}`);
      await this.post({ kind: 'response', id: message.id, result: await handler(message.params) });
    } catch (e) {
      await this.post({ kind: 'response', id: message.id, error: (e as Error).message });
    }
  }

  private post(message: HostToWebview): Thenable<boolean> {
    return this.panel.webview.postMessage(message);
  }

  private dispose(): void {
    SpecflowPanel.current = undefined;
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
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${asset('main.css')}" />
  <title>Specflow</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" nonce="${nonce}" src="${asset('main.js')}"></script>
</body>
</html>`;
}
