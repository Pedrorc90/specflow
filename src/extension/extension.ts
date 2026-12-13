import * as vscode from 'vscode';
import { MIN_DESCRIPTION } from '../shared/constants.js';
import type { RpcMethod } from '../shared/protocol.js';
import { RunsTreeProvider } from './runs-tree.js';
import { ServerConnection, type Session } from './server-connection.js';
import { TelarPanel } from './telar-panel.js';
import { runEditorAction, vscodeEditorPort } from './vscode-editor-port.js';

/** The extension is a client: runs execute in the Telar server, never here. */
export function activate(context: vscode.ExtensionContext): void {
  const changed = new vscode.EventEmitter<void>();
  const log = vscode.window.createOutputChannel('Telar · agente');
  const connection = new ServerConnection(
    vscode.Uri.joinPath(context.extensionUri, 'dist', 'telar.cjs').fsPath,
    (m, repoId) => {
      if (m.kind === 'editor') void runEditorAction(vscodeEditorPort, m).catch(showError);
      else if (m.repoId !== repoId) return; // another repo's news
      else if (m.kind === 'log') log.appendLine(m.line);
      else changed.fire();
    },
    () => changed.fire(),
  );
  context.subscriptions.push(changed, log, connection);

  // The UI works on one repo and does not know its id yet (repo selector: H7b), so it is added here.
  const callFromPanel = async (method: RpcMethod, params: unknown): Promise<unknown> => {
    const session = await connection.ensure();
    if (method === 'newRun') return newRun(session, (params as { workflowId?: string } | undefined)?.workflowId);
    const call = session.client.call.bind(session.client) as (m: RpcMethod, p: unknown) => Promise<unknown>;
    return call(method, { ...(params as object | undefined), repoId: session.repoId });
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
    command('telar.openRun', (runId: string) => open().navigate(`/runs/${runId}`)),
    command('telar.openFactory', open),
    command('telar.newRun', async () => {
      const runId = await newRun(await connection.ensure());
      if (runId) open().navigate(`/runs/${runId}`);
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
      open().navigate(`/runs/${pick.runId}`);
    }),
  );
}

export function deactivate(): void {}

const showError = (e: unknown) => void vscode.window.showErrorMessage(`Telar: ${(e as Error).message}`);

/** Asks for the workflow and its inputs with native prompts, until the UI has its own form (H7b). */
async function newRun({ client, repoId }: Session, workflowId?: string): Promise<string | undefined> {
  const workflows = await client.call('listWorkflows', { repoId });
  const id =
    workflowId ??
    (await vscode.window.showQuickPick(workflows.map((w) => ({ label: w.name, description: `${w.id} v${w.version}`, detail: w.description, id: w.id })), { placeHolder: 'Workflow' }))?.id;
  const workflow = workflows.find((w) => w.id === id);
  if (!workflow) return undefined;

  const input: Record<string, string> = {};
  for (const key of workflow.inputs) {
    const value = await vscode.window.showInputBox({ prompt: `${workflow.name}: ${key}`, ignoreFocusOut: true, validateInput: (v) => (v.trim() ? undefined : 'Obligatorio') });
    if (value === undefined) return undefined;
    input[key] = value;
  }
  const description = await vscode.window.showInputBox({
    prompt: `${workflow.name}: describe la idea o el bug (lo leen los agentes)`,
    placeHolder: 'Ej.: los usuarios deben poder entrar con su cuenta de Google…',
    ignoreFocusOut: true,
    validateInput: (v) => (v.trim().length >= MIN_DESCRIPTION ? undefined : 'Escribe al menos una frase'),
  });
  if (description === undefined) return undefined;
  return client.call('newRun', { repoId, workflowId: workflow.id, input, description });
}
