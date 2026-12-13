import * as vscode from 'vscode';
import type { Session } from './server-connection.js';

const SCHEME = 'telar-diff';
const TASKS_MD = /[\\/]\.telar[\\/]runs[\\/]([^\\/]+)[\\/]artifacts[\\/]tasks\.md$/;

interface Side {
  runId: string;
  taskId: number;
  side: 'before' | 'after';
  /** Not used to read: makes the URI change when the task is redone, so VS Code does not show a stale copy. */
  commit: string;
}

interface Implementation {
  tasks: { id: number; status: keyof typeof STATUS; files: { added: number; removed: number }[] }[];
}

const STATUS = { pending: '○ pendiente', running: '● en curso', review: '⏸ en revisión', done: '✓ hecha', discarded: '– descartada' };

/** Task diffs in VS Code's own diff editor: from a CodeLens over each task of tasks.md, or from the palette. */
export function registerTaskDiff(
  current: () => Promise<Session | undefined>,
  ensure: () => Promise<Session>,
  onChanged: vscode.Event<unknown>,
): vscode.Disposable {
  const lensesChanged = new vscode.EventEmitter<void>();

  const content: vscode.TextDocumentContentProvider = {
    async provideTextDocumentContent(uri) {
      const { runId, taskId, side } = JSON.parse(uri.query) as Side;
      const { client, repoId } = await ensure();
      return client.call('getTaskFile', { repoId, runId, taskId, path: uri.path.slice(1), side });
    },
  };

  const lenses: vscode.CodeLensProvider = {
    onDidChangeCodeLenses: lensesChanged.event,
    async provideCodeLenses(doc) {
      const runId = TASKS_MD.exec(doc.uri.fsPath)?.[1];
      const session = runId && (await current());
      if (!session) return [];
      const { client, repoId } = session;
      const artifact = await client.call('getArtifact', { repoId, runId, artifact: 'implementation' }).catch(() => null);
      const tasks = (artifact?.json as Implementation | undefined)?.tasks ?? [];
      const out: vscode.CodeLens[] = [];
      for (let line = 0; line < doc.lineCount; line++) {
        const id = /^## (\d+)\. /.exec(doc.lineAt(line).text)?.[1];
        if (!id) continue;
        const range = new vscode.Range(line, 0, line, 0);
        const task = tasks.find((t) => t.id === Number(id));
        out.push(new vscode.CodeLens(range, { title: STATUS[task?.status ?? 'pending'], command: 'telar.openRun', arguments: [repoId, runId] }));
        if (!task?.files.length) continue;
        const [added, removed] = [task.files.reduce((n, f) => n + f.added, 0), task.files.reduce((n, f) => n + f.removed, 0)];
        out.push(new vscode.CodeLens(range, { title: `$(diff) Ver diff (+${added} −${removed})`, command: 'telar.openTaskDiff', arguments: [runId, task.id] }));
      }
      return out;
    },
  };

  const openDiff = async (runId: string, taskId: number) => {
    const { client, repoId } = await ensure();
    const changes = await client.call('getTaskFiles', { repoId, runId, taskId });
    if (!changes?.files.length) {
      void vscode.window.showInformationMessage(`La tarea ${taskId} no ha cambiado ningún fichero.`);
      return;
    }
    const uri = (path: string, side: Side['side']) =>
      vscode.Uri.from({ scheme: SCHEME, path: `/${path}`, query: JSON.stringify({ runId, taskId, side, commit: changes.commit } satisfies Side) });
    await vscode.commands.executeCommand(
      'vscode.changes',
      `Tarea ${taskId} · ${runId}`,
      changes.files.map((f) => {
        const before = f.status === 'added' ? undefined : uri(f.oldPath ?? f.path, 'before');
        const after = f.status === 'deleted' ? undefined : uri(f.path, 'after');
        return [after ?? before, before, after];
      }),
    );
  };

  /** From the palette there is no task yet: offers the ones waiting for review in this repo. */
  const pickTask = async () => {
    const { client, repoId } = await ensure();
    const waiting = (await client.call('listRuns', { repoId })).flatMap((r) => {
      const id = /^task:(\d+)$/.exec(r.pendingGate?.subject ?? '')?.[1];
      return id ? [{ label: `${r.title} · tarea ${id}`, description: r.pendingGate!.reason, runId: r.runId, taskId: Number(id) }] : [];
    });
    const pick = await vscode.window.showQuickPick(waiting, { placeHolder: waiting.length ? 'Tarea que revisar' : 'Ninguna tarea espera revisión en este repo' });
    if (pick) await openDiff(pick.runId, pick.taskId);
  };

  return vscode.Disposable.from(
    lensesChanged,
    onChanged(() => lensesChanged.fire()),
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, content),
    vscode.languages.registerCodeLensProvider({ scheme: 'file', pattern: '**/.telar/runs/*/artifacts/tasks.md' }, lenses),
    vscode.commands.registerCommand('telar.openTaskDiff', (runId?: string, taskId?: number) =>
      (runId && taskId !== undefined ? openDiff(runId, taskId) : pickTask()).catch((e: Error) => void vscode.window.showErrorMessage(`Telar: ${e.message}`)),
    ),
  );
}
