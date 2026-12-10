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
    getRun: async ({ runId }) => {
      const sf = await getSpecflow();
      const [state, workflow] = await Promise.all([sf.store.loadState(runId), sf.engine.getWorkflow(runId)]);
      return {
        summary: toRunSummary(state, sf, workflow),
        phases: workflow.phases.map((p) => {
          const ps = state.phases[p.id] ?? { status: 'pending' as const, attempts: 0 };
          return {
            id: p.id,
            name: p.name,
            kind: p.kind,
            views: p.views,
            artifact: p.output.artifact,
            gateType: p.gate.type,
            status: ps.status,
            attempts: ps.attempts,
            gate: ps.gate,
            lastError: ps.lastError,
            reentry: ps.reentry ? { ...ps.reentry, from: workflow.phases.find((x) => x.id === ps.reentry!.from)?.name ?? ps.reentry.from } : undefined,
          };
        }),
      };
    },
    getArtifact: async ({ runId, artifact }) => {
      const { store } = await getSpecflow();
      if (!(await store.hasArtifact(runId, artifact))) return null;
      const [json, markdown, versions] = await Promise.all([
        store.loadArtifact(runId, artifact),
        store.loadArtifactMarkdown(runId, artifact),
        store.artifactVersions(runId, artifact),
      ]);
      return { json, markdown, versions };
    },
    resolveGate: async ({ runId, decision, note }) => {
      const sf = await getSpecflow();
      const gate = decision === 'approve' ? { decision } : { decision, note: note?.trim() || 'Cambios solicitados' };
      void withProgress(decision === 'approve' ? 'Aprobado, continuando…' : 'Rehaciendo la fase…', () => sf.engine.resolveGate(runId, gate)).then(undefined, () => undefined);
    },
    resumeRun: async ({ runId }) => {
      const sf = await getSpecflow();
      void withProgress('Reanudando…', () => sf.engine.resume(runId)).then(undefined, () => undefined);
    },
    openArtifact: async ({ runId, artifact }) => {
      const { store } = await getSpecflow();
      const doc = await vscode.workspace.openTextDocument(store.artifactPath(runId, artifact, 'md'));
      await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });
    },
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
function toRunSummary(s: RunState, sf: Specflow, snapshot?: Workflow): RunSummary {
  let workflow = snapshot;
  try {
    workflow ??= sf.registry.get(s.workflow.id).workflow;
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
