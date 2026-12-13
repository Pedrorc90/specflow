import * as vscode from 'vscode';
import { openInBrowser } from '../client/open-browser.js';
import type { RpcMethod } from '../shared/protocol.js';
import { factoryPath, newRunPath, openUrl, runPath } from '../shared/routes.js';
import { RunsTreeProvider } from './runs-tree.js';
import { ServerConnection } from './server-connection.js';
import { GatesStatusBar } from './status-bar.js';
import { registerTaskDiff } from './task-diff.js';
import { TelarPanel } from './telar-panel.js';
import { runEditorAction, vscodeEditorPort } from './vscode-editor-port.js';

/** What the smoke test can look at. */
export interface TelarApi {
  statusText(): string;
}

/** The extension is a client: runs execute in the Telar server and the UI lives in the browser (or in a panel). */
export function activate(context: vscode.ExtensionContext): TelarApi {
  const changed = new vscode.EventEmitter<string>();
  const log = vscode.window.createOutputChannel('Telar · agente');
  const connection = new ServerConnection(
    vscode.Uri.joinPath(context.extensionUri, 'dist', 'telar.cjs').fsPath,
    (m, repoId) => {
      if (m.kind === 'editor') void runEditorAction(vscodeEditorPort, m).catch(showError);
      else if (m.kind === 'event') changed.fire(m.repoId);
      else if (m.repoId === repoId) log.appendLine(m.line);
    },
    () => changed.fire(''),
  );
  context.subscriptions.push(changed, log, connection);

  const callFromPanel = async (method: RpcMethod, params: unknown): Promise<unknown> => {
    const { client } = await connection.ensure();
    return (client.call.bind(client) as (m: RpcMethod, p: unknown) => Promise<unknown>)(method, params);
  };
  const usesPanel = () => vscode.workspace.getConfiguration('telar').get<string>('ui') === 'panel';

  /** Shows a route of the UI wherever the user wants it. */
  const show = async (route: string) => {
    const { client } = await connection.ensure();
    if (usesPanel()) TelarPanel.show(context.extensionUri, callFromPanel, changed.event).navigate(route);
    else openInBrowser(openUrl(client.server, route));
  };
  const command = (id: string, action: (...args: never[]) => unknown) =>
    vscode.commands.registerCommand(id, async (...args: never[]) => {
      try {
        await action(...args);
      } catch (e) {
        showError(e);
      }
    });

  const runsTree = new RunsTreeProvider(async () => {
    const session = await connection.current();
    return session ? session.client.call('listRuns', { repoId: session.repoId }) : [];
  });
  const statusBar = new GatesStatusBar(async () => (await connection.attached())?.call('listRuns', {}));
  context.subscriptions.push(
    statusBar,
    vscode.window.registerTreeDataProvider('telar.runs', runsTree),
    changed.event(() => {
      runsTree.refresh();
      void statusBar.refresh();
    }),
    registerTaskDiff(() => connection.current(), () => connection.ensure(), changed.event),
    command('telar.start', () => connection.start()),
    command('telar.refreshRuns', () => changed.fire('')),
    command('telar.openRun', (repoId: string, runId: string) => show(runPath({ repoId, runId }))),
    command('telar.openInbox', () => show(factoryPath())),
    command('telar.open', async () => {
      if (usesPanel() && TelarPanel.reveal()) return; // it stays where the user left it
      const { repoId } = await connection.ensure();
      await show(factoryPath(repoId));
    }),
    command('telar.newRun', async () => {
      const { repoId } = await connection.ensure();
      await show(newRunPath({ repoId }));
    }),
    command('telar.resumeRun', async () => {
      const { client, repoId } = await connection.ensure();
      const paused = (await client.call('listRuns', { repoId })).filter((r) => r.status === 'paused');
      const pick = await vscode.window.showQuickPick(
        paused.map((r) => ({ label: r.title, description: `${r.workflow.name} · ${r.currentPhase.name}`, runId: r.runId })),
        { placeHolder: paused.length ? 'Run que reanudar' : 'No hay runs pausados' },
      );
      if (!pick) return;
      await client.call('resumeRun', { repoId, runId: pick.runId });
      await show(runPath({ repoId, runId: pick.runId }));
    }),
  );

  void offerStart(connection);
  return { statusText: () => statusBar.text };
}

export function deactivate(): void {}

const showError = (e: unknown) => void vscode.window.showErrorMessage(`Telar: ${(e as Error).message}`);

/** Once per window, when it opens and the server is not there. */
async function offerStart(connection: ServerConnection): Promise<void> {
  if (await connection.attached()) return;
  const start = 'Arrancar Telar';
  if ((await vscode.window.showInformationMessage('Telar no está arrancado.', start)) !== start) return;
  await connection.start().catch(showError);
}
