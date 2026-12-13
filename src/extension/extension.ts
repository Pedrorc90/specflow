import * as vscode from 'vscode';
import type { RpcMethod } from '../shared/protocol.js';
import { RunsTreeProvider } from './runs-tree.js';
import { ServerConnection } from './server-connection.js';
import { TelarPanel } from './telar-panel.js';
import { factoryPath, newRunPath, runPath } from '../shared/routes.js';
import { runEditorAction, vscodeEditorPort } from './vscode-editor-port.js';

/** The extension is a client: runs execute in the Telar server, never here. */
export function activate(context: vscode.ExtensionContext): void {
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
  const open = () => TelarPanel.show(context.extensionUri, callFromPanel, changed.event);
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
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('telar.runs', runsTree),
    changed.event(() => runsTree.refresh()),
    command('telar.refreshRuns', () => runsTree.refresh()),
    command('telar.openRun', (repoId: string, runId: string) => open().navigate(runPath({ repoId, runId }))),
    command('telar.openFactory', async () => {
      const { repoId } = await connection.ensure();
      const isNew = !TelarPanel.isOpen;
      const panel = open();
      if (isNew) panel.navigate(factoryPath(repoId)); // an open one stays where the user left it
    }),
    command('telar.newRun', async () => {
      const { repoId } = await connection.ensure();
      open().navigate(newRunPath({ repoId }));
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
      open().navigate(runPath({ repoId, runId: pick.runId }));
    }),
  );
}

export function deactivate(): void {}

const showError = (e: unknown) => void vscode.window.showErrorMessage(`Telar: ${(e as Error).message}`);
