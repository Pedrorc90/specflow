import * as vscode from 'vscode';
import { ClaudeCliRuntime, createTelar, FakeRuntime, type AgentRuntime, type RunEvent, type RunState, type Workflow } from '../core/index.js';
import { prMarkdown, type DigestArtifact } from '../core/spec/digest.js';
import type { RunSummary } from '../shared/protocol.js';
import { offerFolderMigration, offerSettingsCopy, setting } from './migration.js';
import { RunsTreeProvider } from './runs-tree.js';
import { TelarPanel, type RpcHandlers } from './telar-panel.js';

type Telar = Awaited<ReturnType<typeof createTelar>>;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  let telar: Promise<Telar> | undefined;
  const changed = new vscode.EventEmitter<void>();
  const log = vscode.window.createOutputChannel('Telar · agente');
  context.subscriptions.push(changed, log);

  const createRuntime = (): AgentRuntime => {
    if (setting<string>('runtime') === 'fake') return new FakeRuntime();
    return new ClaudeCliRuntime({ claudePath: setting<string>('claudePath') || 'claude', eurPerUsd: setting<number>('eurPerUsd') ?? 0.9 });
  };

  // Lazily wire the core for the first workspace folder.
  const getTelar = (): Promise<Telar> => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return Promise.reject(new Error('Telar needs an open folder'));
    telar ??= createTelar({
      repoRoot: folder.uri.fsPath,
      bundledWorkflowsDir: vscode.Uri.joinPath(context.extensionUri, 'workflows').fsPath,
      bundledPromptsDir: vscode.Uri.joinPath(context.extensionUri, 'prompts').fsPath,
      bundledTemplatesDir: vscode.Uri.joinPath(context.extensionUri, 'templates').fsPath,
      runtime: createRuntime(),
      onChange: () => changed.fire(),
      onEvent: (runId, e) => logEvent(log, runId, e),
    });
    return telar;
  };

  // Runs edited outside this window (git pull, another instance) also refresh the UI.
  const watcher = vscode.workspace.createFileSystemWatcher('**/{.telar,.specflow}/runs/*/state.json');
  watcher.onDidChange(() => changed.fire());
  watcher.onDidCreate(() => changed.fire());
  context.subscriptions.push(watcher);
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      const affects = (key: string) => e.affectsConfiguration(`telar${key}`) || e.affectsConfiguration(`specflow${key}`);
      if (!affects('')) return;
      // Runtime settings apply to the next phase that starts; runs already executing keep their runtime.
      if (['runtime', 'claudePath', 'eurPerUsd'].some((k) => affects(`.${k}`))) telar = undefined;
      changed.fire();
    }),
  );

  const handlers: RpcHandlers = {
    listRuns: async () => {
      const core = await getTelar();
      const states = await Promise.all((await core.store.listRuns()).map((id) => core.store.loadState(id)));
      return states.map((s) => toRunSummary(s, core)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    listWorkflows: async () =>
      (await getTelar()).registry.list().map((w) => ({
        id: w.id,
        name: w.name,
        version: w.version,
        description: w.description,
        phases: w.phases.map((p) => ({ id: p.id, name: p.name })),
      })),
    newRun: async ({ workflowId }) => newRun(await getTelar(), workflowId),
    getConfig: async () => ({ weeklyBudgetEur: setting<number>('weeklyBudgetEur') || undefined }),
    getRun: async ({ runId }) => {
      const core = await getTelar();
      const [state, workflow] = await Promise.all([core.store.loadState(runId), core.engine.getWorkflow(runId)]);
      return {
        summary: toRunSummary(state, core, workflow),
        input: state.input,
        worktree: state.worktree,
        closed: state.closed,
        currentBranch: state.worktree && !state.closed ? await core.worktrees?.currentBranch().catch(() => undefined) : undefined,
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
      const { store } = await getTelar();
      if (!(await store.hasArtifact(runId, artifact))) return null;
      const [json, markdown, versions] = await Promise.all([
        store.loadArtifact(runId, artifact),
        store.loadArtifactMarkdown(runId, artifact),
        store.artifactVersions(runId, artifact),
      ]);
      return { json, markdown, versions };
    },
    resolveGate: async ({ runId, decision, note }) => {
      const core = await getTelar();
      const gate = decision === 'request_changes' ? { decision, note: note?.trim() || 'Cambios solicitados' } : { decision };
      const label = { approve: 'Aprobado, continuando…', request_changes: 'Rehaciendo…', discard: 'Descartando la tarea…' }[decision];
      void withProgress(label, () => core.engine.resolveGate(runId, gate)).then(undefined, (e: Error) => void vscode.window.showErrorMessage(e.message));
    },
    closeRun: async ({ runId, branch }) => {
      const core = await getTelar();
      const label = { merge: 'Fusionando la rama…', keep: 'Cerrando el spec…', discard: 'Descartando la rama…' }[branch];
      try {
        await withProgress(label, () => core.engine.close(runId, branch));
      } catch (e) {
        void vscode.window.showErrorMessage((e as Error).message, { modal: true });
        throw e;
      }
    },
    updateDesign: async ({ runId }) => {
      const core = await getTelar();
      await core.engine.updateDesignWithDeviations(runId);
    },
    copyPr: async ({ runId }) => {
      const core = await getTelar();
      const state = await core.store.loadState(runId);
      const digest = (await core.store.loadArtifact(runId, 'digest')) as DigestArtifact;
      await vscode.env.clipboard.writeText(prMarkdown(state.title, digest, state.worktree?.branch));
      void vscode.window.showInformationMessage('Descripción del PR copiada al portapapeles.');
    },
    getTaskDiff: async ({ runId, taskId }) => {
      const core = await getTelar();
      const state = await core.store.loadState(runId);
      const ts = Object.values(state.phases).find((p) => p.tasks?.[String(taskId)])?.tasks?.[String(taskId)];
      if (!core.worktrees || !state.worktree || !ts?.base || !ts.commit) return null;
      return {
        diff: await core.worktrees.diff(state.worktree, ts.base, ts.commit),
        worktreePath: state.worktree.path,
        base: ts.base,
        commit: ts.commit,
      };
    },
    resumeRun: async ({ runId }) => {
      const core = await getTelar();
      void withProgress('Reanudando…', () => core.engine.resume(runId)).then(undefined, () => undefined);
    },
    openArtifact: async ({ runId, artifact }) => {
      const { store } = await getTelar();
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
    listContext: async () => (await getTelar()).context.list(),
    openContext: async ({ file }) => {
      const core = await getTelar();
      const uri = vscode.Uri.file(core.context.path(file));
      try {
        await vscode.workspace.fs.stat(uri);
      } catch {
        await vscode.workspace.fs.writeFile(uri, new Uint8Array());
      }
      await vscode.window.showTextDocument(uri, { viewColumn: vscode.ViewColumn.Beside });
    },
    appendContext: async ({ file, text }) => {
      const core = await getTelar();
      try {
        await core.context.append(file, text);
      } catch (e) {
        void vscode.window.showErrorMessage((e as Error).message);
        throw e;
      }
      void vscode.window.showInformationMessage(`Añadido a ${vscode.workspace.asRelativePath(core.context.path(file))}.`);
    },
  };

  const open = () => TelarPanel.show(context.extensionUri, handlers, changed.event);

  const runsTree = new RunsTreeProvider(() => handlers.listRuns());
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('telar.runs', runsTree),
    changed.event(() => runsTree.refresh()),
    vscode.commands.registerCommand('telar.refreshRuns', () => runsTree.refresh()),
    vscode.commands.registerCommand('telar.openRun', (runId: string) => open().navigate(`/runs/${runId}`)),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('telar.openFactory', open),
    vscode.commands.registerCommand('telar.newRun', async () => {
      const runId = await newRun(await getTelar());
      if (runId) open().navigate(`/runs/${runId}`);
    }),
    vscode.commands.registerCommand('telar.resumeRun', async () => {
      const core = await getTelar();
      const runs = await Promise.all((await core.store.listRuns()).map((id) => core.store.loadState(id)));
      const openRuns = runs.filter((r) => !['done', 'cancelled'].includes(r.status));
      const pick = await vscode.window.showQuickPick(
        openRuns.map((r) => ({ label: r.title, description: `${r.workflow.id} · ${r.currentPhase} · ${r.status}`, runId: r.runId })),
        { placeHolder: openRuns.length ? 'Run to resume' : 'No open runs' },
      );
      if (!pick) return;
      await withProgress(`Resuming ${pick.label}`, () => core.engine.resume(pick.runId));
      open().navigate(`/runs/${pick.runId}`);
    }),
  );

  // Not awaited: a pending notification must not hold up the activation.
  const repoRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (repoRoot) {
    void offerFolderMigration(repoRoot, {
      isBusy: () => busy > 0,
      runningRuns: async () => {
        const { store } = await getTelar();
        const states = await Promise.all((await store.listRuns()).map((id) => store.loadState(id)));
        return states.filter((s) => s.status === 'running').map((s) => s.title);
      },
      onMigrated: () => {
        telar = undefined; // rebuilt on the folder in use now
        changed.fire();
      },
    });
  }
  void offerSettingsCopy(context);
}

export function deactivate(): void {}

/** Phase names come from the run's workflow when it is still registered; ids are the fallback. */
function toRunSummary(s: RunState, core: Telar, snapshot?: Workflow): RunSummary {
  let workflow = snapshot;
  try {
    workflow ??= core.registry.get(s.workflow.id).workflow;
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
export async function newRun(core: Telar, workflowId?: string): Promise<string | undefined> {
  const workflows = core.registry.list();
  if (core.registry.problems.length) {
    void vscode.window.showWarningMessage(`Telar: ${core.registry.problems.length} workflow(s) failed to load`, 'Show').then((a) => {
      if (a) void vscode.window.showErrorMessage(core.registry.problems.map((p) => `${p.source}: ${p.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`).join('\n'), { modal: true });
    });
  }
  const id =
    workflowId ??
    (await vscode.window.showQuickPick(workflows.map((w) => ({ label: w.name, description: `${w.id} v${w.version}`, detail: w.description, id: w.id })), { placeHolder: 'Workflow' }))?.id;
  if (!id) return undefined;

  const workflow = core.registry.get(id).workflow;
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

  const run = await core.engine.create(id, input);
  void withProgress(`Running ${run.title}`, () => core.engine.step(run.runId));
  return run.runId;
}

/** Engine operations in flight in this window; the state folder is not moved under them. */
let busy = 0;

function withProgress<T>(title: string, task: () => Promise<T>): Thenable<T> {
  const tracked = () => {
    busy++;
    return task().finally(() => busy--);
  };
  return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Telar: ${title}` }, tracked).then(undefined, (e: Error) => {
    void vscode.window.showErrorMessage(`Telar: ${e.message}`);
    throw e;
  });
}

/** One readable line per event in the "Telar · agente" output channel. */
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
