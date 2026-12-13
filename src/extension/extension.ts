import * as vscode from 'vscode';
import { ClaudeCliRuntime, createSpecflow, FakeRuntime, type AgentRuntime, type RunEvent, type RunState, type Workflow } from '../core/index.js';
import { prMarkdown, type DigestArtifact } from '../core/spec/digest.js';
import type { RunSummary } from '../shared/protocol.js';
import { RunsTreeProvider } from './runs-tree.js';
import { SpecflowPanel, type RpcHandlers } from './specflow-panel.js';

type Specflow = Awaited<ReturnType<typeof createSpecflow>>;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  let specflow: Promise<Specflow> | undefined;
  const changed = new vscode.EventEmitter<void>();
  const log = vscode.window.createOutputChannel('Specflow · agente');
  context.subscriptions.push(changed, log);

  const createRuntime = (): AgentRuntime => {
    const cfg = vscode.workspace.getConfiguration('specflow');
    if (cfg.get<string>('runtime') === 'fake') return new FakeRuntime();
    return new ClaudeCliRuntime({ claudePath: cfg.get<string>('claudePath') || 'claude', eurPerUsd: cfg.get<number>('eurPerUsd') ?? 0.9 });
  };

  // Lazily wire the core for the first workspace folder.
  const getSpecflow = (): Promise<Specflow> => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return Promise.reject(new Error('Specflow needs an open folder'));
    specflow ??= createSpecflow({
      repoRoot: folder.uri.fsPath,
      bundledWorkflowsDir: vscode.Uri.joinPath(context.extensionUri, 'workflows').fsPath,
      bundledPromptsDir: vscode.Uri.joinPath(context.extensionUri, 'prompts').fsPath,
      bundledTemplatesDir: vscode.Uri.joinPath(context.extensionUri, 'templates').fsPath,
      runtime: createRuntime(),
      onChange: () => changed.fire(),
      onEvent: (runId, e) => logEvent(log, runId, e),
    });
    return specflow;
  };

  // Runs edited outside this window (git pull, another instance) also refresh the UI.
  const watcher = vscode.workspace.createFileSystemWatcher('**/.specflow/runs/*/state.json');
  watcher.onDidChange(() => changed.fire());
  watcher.onDidCreate(() => changed.fire());
  context.subscriptions.push(watcher);
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('specflow')) return;
      // Runtime settings apply to the next phase that starts; runs already executing keep their runtime.
      if (['runtime', 'claudePath', 'eurPerUsd'].some((k) => e.affectsConfiguration(`specflow.${k}`))) specflow = undefined;
      changed.fire();
    }),
  );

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
        input: state.input,
        worktree: state.worktree,
        closed: state.closed,
        currentBranch: state.worktree && !state.closed ? await sf.worktrees?.currentBranch().catch(() => undefined) : undefined,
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
      const gate = decision === 'request_changes' ? { decision, note: note?.trim() || 'Cambios solicitados' } : { decision };
      const label = { approve: 'Aprobado, continuando…', request_changes: 'Rehaciendo…', discard: 'Descartando la tarea…' }[decision];
      void withProgress(label, () => sf.engine.resolveGate(runId, gate)).then(undefined, (e: Error) => void vscode.window.showErrorMessage(e.message));
    },
    closeRun: async ({ runId, branch }) => {
      const sf = await getSpecflow();
      const label = { merge: 'Fusionando la rama…', keep: 'Cerrando el spec…', discard: 'Descartando la rama…' }[branch];
      try {
        await withProgress(label, () => sf.engine.close(runId, branch));
      } catch (e) {
        void vscode.window.showErrorMessage((e as Error).message, { modal: true });
        throw e;
      }
    },
    updateDesign: async ({ runId }) => {
      const sf = await getSpecflow();
      await sf.engine.updateDesignWithDeviations(runId);
    },
    copyPr: async ({ runId }) => {
      const sf = await getSpecflow();
      const state = await sf.store.loadState(runId);
      const digest = (await sf.store.loadArtifact(runId, 'digest')) as DigestArtifact;
      await vscode.env.clipboard.writeText(prMarkdown(state.title, digest, state.worktree?.branch));
      void vscode.window.showInformationMessage('Descripción del PR copiada al portapapeles.');
    },
    getTaskDiff: async ({ runId, taskId }) => {
      const sf = await getSpecflow();
      const state = await sf.store.loadState(runId);
      const ts = Object.values(state.phases).find((p) => p.tasks?.[String(taskId)])?.tasks?.[String(taskId)];
      if (!sf.worktrees || !state.worktree || !ts?.base || !ts.commit) return null;
      return {
        diff: await sf.worktrees.diff(state.worktree, ts.base, ts.commit),
        worktreePath: state.worktree.path,
        base: ts.base,
        commit: ts.commit,
      };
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
    openFile: async ({ path }) => {
      const root = vscode.workspace.workspaceFolders?.[0]?.uri;
      if (!root) return;
      const uri = vscode.Uri.joinPath(root, path);
      // Never leave the workspace: the path comes from an LLM-written artifact.
      if (!uri.fsPath.toLowerCase().startsWith(root.fsPath.toLowerCase())) return;
      try {
        await vscode.window.showTextDocument(uri, { viewColumn: vscode.ViewColumn.Beside, preview: true });
      } catch {
        void vscode.window.showInformationMessage(`«${path}» todavía no existe (lo creará la implementación).`);
      }
    },
    listContext: async () => (await getSpecflow()).context.list(),
    openContext: async ({ file }) => {
      const sf = await getSpecflow();
      const uri = vscode.Uri.file(sf.context.path(file));
      try {
        await vscode.workspace.fs.stat(uri);
      } catch {
        await vscode.workspace.fs.writeFile(uri, new Uint8Array());
      }
      await vscode.window.showTextDocument(uri, { viewColumn: vscode.ViewColumn.Beside });
    },
    appendContext: async ({ file, text }) => {
      const sf = await getSpecflow();
      try {
        await sf.context.append(file, text);
      } catch (e) {
        void vscode.window.showErrorMessage((e as Error).message);
        throw e;
      }
      void vscode.window.showInformationMessage(`Añadido a ${vscode.workspace.asRelativePath(sf.context.path(file))}.`);
    },
  };

  const open = () => SpecflowPanel.show(context.extensionUri, handlers, changed.event);

  const runsTree = new RunsTreeProvider(() => handlers.listRuns());
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('specflow.runs', runsTree),
    changed.event(() => runsTree.refresh()),
    vscode.commands.registerCommand('specflow.refreshRuns', () => runsTree.refresh()),
    vscode.commands.registerCommand('specflow.openRun', (runId: string) => open().navigate(`/runs/${runId}`)),
  );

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
    pendingGate: s.status === 'awaiting_gate' && pending ? { type: pending.type, subject: pending.subject, reason: pending.reason } : undefined,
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

  const description = await vscode.window.showInputBox({
    prompt: `${workflow.name}: describe la idea o el bug (lo leen los agentes)`,
    placeHolder: 'Ej.: los usuarios deben poder entrar con su cuenta de Google…',
    ignoreFocusOut: true,
    validateInput: (v) => (v.trim().length >= 10 ? undefined : 'Escribe al menos una frase'),
  });
  if (description === undefined) return undefined;
  input.description = description.trim();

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

/** One readable line per event in the "Specflow · agente" output channel. */
function logEvent(log: vscode.OutputChannel, runId: string, e: RunEvent): void {
  const time = e.at.slice(11, 19);
  const where = e.phase ? `${runId} · ${e.phase}` : runId;
  const detail = (() => {
    switch (e.type) {
      case 'agent.tool_call': {
        const input = e.input as Record<string, unknown> | undefined;
        const arg = input?.command ?? input?.file_path ?? input?.pattern ?? input?.path ?? '';
        return `🔧 ${String(e.tool)} ${String(arg)}`.trim();
      }
      case 'agent.step':
        return `💬 ${String(e.text).replace(/\s+/g, ' ').slice(0, 200)}`;
      case 'agent.permission_denied':
        return `⛔ denegado ${String(e.tool)} ${JSON.stringify(e.input ?? '')}`;
      case 'agent.warning':
        return `⚠ ${String(e.text)}`;
      case 'agent.tokens':
        return undefined; // folded into phase cost
      case 'agent.started':
        return `▶ agente (intento ${String(e.attempt)}, ${String(e.model)})`;
      case 'agent.failed':
        return `✕ ${String(e.error)}`;
      case 'artifact.invalid':
        return `✕ salida inválida: ${(e.errors as string[]).join('; ')}`;
      case 'artifact.saved':
        return `✓ ${String(e.artifact)} v${String(e.version)}`;
      case 'gate.evaluated':
        return `⏸ gate ${String(e.gate)} → ${String(e.result)}${e.reason ? ` (${String(e.reason).split('\n')[0]})` : ''}`;
      default:
        return e.type.startsWith('run.') || e.type.startsWith('phase.') ? `· ${e.type}${e.reason ? `: ${String(e.reason)}` : ''}` : undefined;
    }
  })();
  if (detail) log.appendLine(`[${time}] ${where}  ${detail}`);
  if (e.type === 'agent.started') log.show(true);
}
