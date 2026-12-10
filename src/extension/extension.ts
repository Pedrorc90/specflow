import * as vscode from 'vscode';
import { createSpecflow, FakeRuntime, type RunState, type Workflow } from '../core/index.js';
import type { RunSummary } from '../shared/protocol.js';
import { SpecflowPanel, type RpcHandlers } from './specflow-panel.js';

type Specflow = Awaited<ReturnType<typeof createSpecflow>>;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  let specflow: Promise<Specflow> | undefined;
  const changed = new vscode.EventEmitter<void>();
  context.subscriptions.push(changed);

  // Lazily wire the core for the first workspace folder.
  const getSpecflow = (): Promise<Specflow> => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return Promise.reject(new Error('Specflow needs an open folder'));
    specflow ??= createSpecflow({
      repoRoot: folder.uri.fsPath,
      bundledWorkflowsDir: vscode.Uri.joinPath(context.extensionUri, 'workflows').fsPath,
      runtime: new FakeRuntime(), // real ClaudeAgentRuntime arrives in H3
      onChange: () => changed.fire(),
    });
    return specflow;
  };

  // Runs edited outside this window (git pull, another instance) also refresh the UI.
  const watcher = vscode.workspace.createFileSystemWatcher('**/.specflow/runs/*/state.json');
  watcher.onDidChange(() => changed.fire());
  watcher.onDidCreate(() => changed.fire());
  context.subscriptions.push(watcher);
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('specflow') && changed.fire()));

  const handlers: RpcHandlers = {
    listRuns: async () => {
      const sf = await getSpecflow();
      const states = await Promise.all((await sf.store.listRuns()).map((id) => sf.store.loadState(id)));
      return states.map((s) => toRunSummary(s, sf)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    listWorkflows: async () =>
      (await getSpecflow()).registry.list().map((w) => ({
        id: w.id,
        name: w.name,
        version: w.version,
        description: w.description,
        phases: w.phases.map((p) => ({ id: p.id, name: p.name })),
      })),
    newRun: async ({ workflowId }) => newRun(await getSpecflow(), workflowId),
    getConfig: async () => ({ weeklyBudgetEur: vscode.workspace.getConfiguration('specflow').get<number>('weeklyBudgetEur') || undefined }),
  };

  const open = () => SpecflowPanel.show(context.extensionUri, handlers, changed.event);

  context.subscriptions.push(
    vscode.commands.registerCommand('specflow.openFactory', open),
    vscode.commands.registerCommand('specflow.newRun', async () => {
      const runId = await newRun(await getSpecflow());
      if (runId) open().navigate(`/runs/${runId}`);
    }),
    vscode.commands.registerCommand('specflow.resumeRun', async () => {
      const sf = await getSpecflow();
      const runs = await Promise.all((await sf.store.listRuns()).map((id) => sf.store.loadState(id)));
      const openRuns = runs.filter((r) => !['done', 'cancelled'].includes(r.status));
      const pick = await vscode.window.showQuickPick(
        openRuns.map((r) => ({ label: r.title, description: `${r.workflow.id} · ${r.currentPhase} · ${r.status}`, runId: r.runId })),
        { placeHolder: openRuns.length ? 'Run to resume' : 'No open runs' },
      );
      if (!pick) return;
      await withProgress(`Resuming ${pick.label}`, () => sf.engine.resume(pick.runId));
      open().navigate(`/runs/${pick.runId}`);
    }),
  );
}

export function deactivate(): void {}

/** Phase names come from the run's workflow when it is still registered; ids are the fallback. */
function toRunSummary(s: RunState, sf: Specflow): RunSummary {
  let workflow: Workflow | undefined;
  try {
    workflow = sf.registry.get(s.workflow.id).workflow;
  } catch {
    workflow = undefined;
  }
  const nameOf = (id: string) => workflow?.phases.find((p) => p.id === id)?.name ?? id;
  const pending = s.phases[s.currentPhase]?.pendingGate;
  return {
    runId: s.runId,
    title: s.title,
    workflow: { id: s.workflow.id, name: workflow?.name ?? s.workflow.id, version: s.workflow.version },
    status: s.status,
    currentPhase: { id: s.currentPhase, name: nameOf(s.currentPhase) },
    phases: Object.entries(s.phases).map(([id, p]) => ({ id, name: nameOf(id), status: p.status })),
    pendingGate: s.status === 'awaiting_gate' && pending ? { type: pending.type, reason: pending.reason } : undefined,
    costEur: s.usage.costEur,
    updatedAt: s.updatedAt,
  };
}

/** QuickPick the workflow, then ask for every `{{input.x}}` used by its run_naming. */
export async function newRun(sf: Specflow, workflowId?: string): Promise<string | undefined> {
  const workflows = sf.registry.list();
  if (sf.registry.problems.length) {
    void vscode.window.showWarningMessage(`Specflow: ${sf.registry.problems.length} workflow(s) failed to load`, 'Show').then((a) => {
      if (a) void vscode.window.showErrorMessage(sf.registry.problems.map((p) => `${p.source}: ${p.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`).join('\n'), { modal: true });
    });
  }
  const id =
    workflowId ??
    (await vscode.window.showQuickPick(workflows.map((w) => ({ label: w.name, description: `${w.id} v${w.version}`, detail: w.description, id: w.id })), { placeHolder: 'Workflow' }))?.id;
  if (!id) return undefined;

  const workflow = sf.registry.get(id).workflow;
  const keys = [...new Set([...workflow.run_naming.matchAll(/\{\{\s*input\.(\w+)\s*\}\}/g)].map((m) => m[1]!))];
  const input: Record<string, string> = {};
  for (const key of keys) {
    const value = await vscode.window.showInputBox({ prompt: `${workflow.name}: ${key}`, ignoreFocusOut: true, validateInput: (v) => (v.trim() ? undefined : 'Required') });
    if (value === undefined) return undefined;
    input[key] = value.trim();
  }

  const run = await sf.engine.create(id, input);
  void withProgress(`Running ${run.title}`, () => sf.engine.step(run.runId));
  return run.runId;
}

function withProgress<T>(title: string, task: () => Promise<T>): Thenable<T> {
  return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Specflow: ${title}` }, task).then(undefined, (e: Error) => {
    void vscode.window.showErrorMessage(`Specflow: ${e.message}`);
    throw e;
  });
}
