import { access, mkdir, open, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { prMarkdown, type DigestArtifact } from '../core/spec/digest.js';
import { loadWorkflow, type Workflow } from '../core/index.js';
import type { FactoryConfig, RpcHandlers, RunSummary } from '../shared/protocol.js';
import { newRunErrors } from '../shared/new-run.js';
import type { EditorPort } from './editor-port.js';
import type { RepoHub } from './repo-hub.js';
import type { RunQueue } from './run-queue.js';
import { changedFiles, fileAt } from './task-files.js';
import { runStats, type DigestDeviations } from './run-stats.js';
import { phaseHistory } from './phase-history.js';
import { checkWorkflow, saveWorkflowFile } from './workflow-files.js';
import { editFlow, editPhase } from './workflow-edit.js';
import { phaseBlocks } from './phase-blocks.js';
import { toRunSummary, toWorkflowSummary, workflowInputs } from './run-summary.js';

export interface HandlerDeps {
  hub: RepoHub;
  queue: RunQueue;
  /** The editor of the client these handlers answer to. */
  editor: EditorPort;
  /** Where a file of the repo opens for this client: its own editor or another client's. */
  openerFor(repoId: string): EditorPort;
  attachEditor(repoId: string): void;
  config: FactoryConfig;
  shutdown(): void;
}

/** Telar's RPC surface, independent of the transport and of any editor. */
export function createHandlers({ hub, queue, editor, openerFor, attachEditor, config, shutdown }: HandlerDeps): RpcHandlers {
  const originOf = (repoId: string, source: string): 'bundled' | 'project' =>
    resolve(source).toLowerCase().startsWith(resolve(hub.entry(repoId).path, '.telar').toLowerCase()) ? 'project' : 'bundled';

  /** Checks the inputs the workflow needs and queues a new run of it. */
  const startRun = async (repoId: string, workflow: Workflow, input: Record<string, string>, description: string, options?: { yaml: string; test: true }) => {
    const core = await hub.get(repoId);
    const keys = workflowInputs(workflow);
    const errors = Object.entries(newRunErrors(keys, input ?? {}, description ?? ''));
    if (errors.length) throw new Error(`No se puede crear el run. ${errors.map(([k, e]) => `${k}: ${e}`).join('. ')}.`);
    const values = Object.fromEntries(keys.map((k) => [k, input[k]!.trim()]));
    return queue.prepare(repoId, async () => {
      const run = await core.engine.create(workflow.id, { ...values, description: description.trim() }, options);
      queue.enqueue({ repoId, runId: run.runId });
      return run.runId;
    });
  };

  const runsOf = async (repoId: string): Promise<RunSummary[]> => {
    const [core, states] = await Promise.all([hub.get(repoId), hub.runs(repoId)]);
    return Promise.all(
      states.map(async (s) => {
        const digest = s.phases.digest?.status === 'passed' ? await core.store.loadArtifact(s.runId, 'digest').catch(() => undefined) : undefined;
        return { ...toRunSummary(s, hub.entry(repoId), core, queue), stats: runStats(s, digest as DigestDeviations | undefined) };
      }),
    );
  };

  /** Reports the failure in the client's editor too: the UI fires these calls without waiting for them. */
  const reported = async <T>(action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (e) {
      editor.notify('error', (e as Error).message);
      throw e;
    }
  };

  const taskCommits = async (repoId: string, runId: string, taskId: number) => {
    const state = await (await hub.get(repoId)).store.loadState(safeId(runId));
    const ts = Object.values(state.phases).find((p) => p.tasks?.[String(taskId)])?.tasks?.[String(taskId)];
    return ts?.base && ts.commit ? { base: ts.base, commit: ts.commit } : undefined;
  };

  return {
    listRepos: () => hub.list(),
    addRepo: ({ path, name }) => hub.add(path, name),
    removeRepo: async ({ repoId }) => {
      if (queue.isBusy(repoId)) throw new Error(`«${hub.entry(repoId).name}» tiene runs ejecutándose o en cola: espera a que paren.`);
      await hub.remove(repoId);
    },

    listRuns: async (params) => {
      const repoId = params?.repoId;
      const repos = repoId ? [hub.entry(repoId).id] : (await hub.list()).filter((r) => r.available).map((r) => r.id);
      // A broken repo must not empty the list of the others; asked for by id, its error is the answer.
      const lists = await Promise.all(repos.map((id) => (repoId ? runsOf(id) : runsOf(id).catch(() => []))));
      return lists.flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    listWorkflows: async ({ repoId }) => (await hub.get(repoId)).registry.list().map(toWorkflowSummary),
    projectCommands: async ({ repoId }) =>
      (await hub.get(repoId)).project().then(
        (p) => ({ source: p.source, test: p.commands.test }),
        (e: Error) => ({ error: e.message }),
      ),
    getWorkflow: async ({ repoId, workflowId }) => {
      const core = await hub.get(repoId);
      const { workflow, source, yaml } = core.registry.get(workflowId);
      // Test runs use fake agents: they say nothing about how a phase really goes.
      const own = (await hub.runs(repoId)).filter((s) => s.workflow.id === workflowId && !s.test);
      const events = await Promise.all(own.map((s) => core.store.readEvents(s.runId).catch(() => [])));
      return {
        summary: toWorkflowSummary(workflow),
        origin: originOf(repoId, source),
        yaml,
        defaults: workflow.defaults,
        phases: workflow.phases,
        history: phaseHistory(events),
      };
    },
    validateWorkflow: async ({ yaml }) => {
      const { ok, errors, warnings, phases, inputs } = checkWorkflow(yaml);
      return { ok, errors, warnings, phases, inputs };
    },
    editWorkflowPhase: async ({ yaml, phaseId, patch }) => editPhase(yaml, phaseId, patch),
    listPhaseBlocks: async ({ repoId }) => phaseBlocks((await hub.get(repoId)).registry.list()).map(({ phase: _phase, ...b }) => b),
    editWorkflowFlow: async ({ repoId, yaml, edit }) => {
      const block = edit.type === 'add' ? phaseBlocks((await hub.get(repoId)).registry.list()).find((b) => b.key === edit.block)?.phase : undefined;
      return editFlow(yaml, edit, block);
    },
    saveWorkflow: async ({ repoId, workflowId, yaml, base }) => {
      const { source } = (await hub.get(repoId)).registry.get(workflowId);
      await saveWorkflowFile({ repoPath: hub.entry(repoId).path, workflowId, source, origin: originOf(repoId, source) }, yaml, base);
      hub.changed(repoId);
    },
    newRun: async ({ repoId, workflowId, input, description }) => {
      const core = await hub.get(repoId);
      return startRun(repoId, core.registry.get(workflowId).workflow, input, description);
    },
    testWorkflow: async ({ repoId, workflowId, yaml, input, description }) => {
      const check = loadWorkflow(yaml);
      if (!check.ok) throw new Error(`El borrador tiene errores: ${check.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`);
      if (check.workflow.id !== workflowId) throw new Error(`El borrador es de «${check.workflow.id}», no de «${workflowId}».`);
      return startRun(repoId, check.workflow, input, description, { yaml, test: true });
    },
    getConfig: async () => config,

    getRun: async ({ repoId, runId }) => {
      const core = await hub.get(repoId);
      const [state, workflow, events] = await Promise.all([
        core.store.loadState(safeId(runId)),
        core.engine.getWorkflow(runId),
        core.store.readEvents(runId).catch(() => []),
      ]);
      return {
        summary: toRunSummary(state, hub.entry(repoId), core, queue, workflow),
        input: state.input,
        worktree: state.worktree,
        closed: state.closed,
        currentBranch: state.worktree && !state.closed ? await core.worktrees?.currentBranch().catch(() => undefined) : undefined,
        hookFailures: events
          .filter((e) => e.type === 'hook.failed')
          .map((e) => ({ at: e.at, hook: String(e.hook), command: String(e.command), exitCode: Number(e.exitCode), output: String(e.output ?? '') }))
          .reverse(),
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
    getArtifact: async ({ repoId, runId, artifact }) => {
      const { store } = await hub.get(repoId);
      if (!(await store.hasArtifact(safeId(runId), safeId(artifact)))) return null;
      const [json, markdown, versions] = await Promise.all([
        store.loadArtifact(runId, artifact),
        store.loadArtifactMarkdown(runId, artifact),
        store.artifactVersions(runId, artifact),
      ]);
      return { json, markdown, versions };
    },

    resolveGate: ({ repoId, runId, decision, note }) =>
      reported(async () => {
        const core = await hub.get(repoId);
        const text = note?.trim();
        await queue.prepare(repoId, async () => {
          const state = await core.engine.applyGate(safeId(runId), decision === 'request_changes' ? { decision, note: text || 'Cambios solicitados' } : { decision });
          // The engine has no note on approvals; it stays in the run's trace.
          if (decision === 'approve' && text) await core.store.appendEvent(runId, { type: 'gate.note', by: 'human', note: text });
          if (state.status === 'running') queue.enqueue({ repoId, runId });
        });
      }),
    resumeRun: ({ repoId, runId }) =>
      reported(async () => {
        const core = await hub.get(repoId);
        await queue.prepare(repoId, async () => {
          if (queue.stateOf({ repoId, runId })) return; // already on its way
          const state = await core.engine.unpause(safeId(runId));
          if (state.status !== 'running') throw new Error(`El run «${runId}» no se puede reanudar (estado: ${state.status}).`);
          queue.enqueue({ repoId, runId });
        });
      }),
    closeRun: ({ repoId, runId, branch }) =>
      reported(async () => {
        const core = await hub.get(repoId);
        await queue.prepare(repoId, () => core.engine.close(safeId(runId), branch));
      }),
    updateDesign: async ({ repoId, runId }) => {
      const core = await hub.get(repoId);
      await queue.prepare(repoId, () => core.engine.updateDesignWithDeviations(safeId(runId)));
    },
    copyPr: async ({ repoId, runId }) => {
      const { store } = await hub.get(repoId);
      const state = await store.loadState(safeId(runId));
      const digest = (await store.loadArtifact(runId, 'digest')) as DigestArtifact;
      await editor.copyToClipboard(prMarkdown(state.title, digest, state.worktree?.branch));
    },
    getTaskDiff: async ({ repoId, runId, taskId }) => {
      const core = await hub.get(repoId);
      const state = await core.store.loadState(safeId(runId));
      const ts = await taskCommits(repoId, runId, taskId);
      if (!core.worktrees || !state.worktree || !ts) return null;
      return {
        diff: await core.worktrees.diff(state.worktree, ts.base, ts.commit),
        worktreePath: state.worktree.path,
        base: ts.base,
        commit: ts.commit,
      };
    },
    getTaskFiles: async ({ repoId, runId, taskId }) => {
      const ts = await taskCommits(repoId, runId, taskId);
      return ts ? { commit: ts.commit, files: await changedFiles(hub.entry(repoId).path, ts.base, ts.commit) } : null;
    },
    getTaskFile: async ({ repoId, runId, taskId, path, side }) => {
      const ts = await taskCommits(repoId, runId, taskId);
      if (!ts) throw new Error(`La tarea ${taskId} no tiene cambios.`);
      return fileAt(hub.entry(repoId).path, side === 'before' ? ts.base : ts.commit, path);
    },

    openArtifact: async ({ repoId, runId, artifact }) => {
      const { store } = await hub.get(repoId);
      await openerFor(repoId).openArtifact(store.artifactPath(safeId(runId), safeId(artifact), 'md'));
    },
    openFile: async ({ repoId, path, line }) => {
      const file = insideRepo(hub.entry(repoId).path, path);
      if (!(await exists(file))) return editor.notify('info', `«${path}» todavía no existe (lo creará la implementación).`);
      await openerFor(repoId).openFile(file, line);
    },
    readFile: async ({ path }) => {
      const file = await realpath(path); // a link inside the repo must not lead out of it
      if (!(await hub.list()).some((r) => contains(r.path, file))) throw new Error(`«${path}» no pertenece a ningún repo registrado.`);
      return readText(file);
    },
    listContext: async ({ repoId }) => (await hub.get(repoId)).context.list(),
    openContext: async ({ repoId, file }) => {
      const path = (await hub.get(repoId)).context.path(file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, '', { flag: 'a' }); // creates it empty if missing
      await openerFor(repoId).openContext(path);
    },
    appendContext: ({ repoId, file, text }) =>
      reported(async () => {
        const { context } = await hub.get(repoId);
        await queue.prepare(repoId, () => context.append(file, text));
        editor.notify('info', `Añadido a ${relative(hub.entry(repoId).path, context.path(file)).split(sep).join('/')}.`);
      }),

    attachEditor: async ({ repoId }) => attachEditor(hub.entry(repoId).id),
    shutdown: async (params) => {
      const { executing } = queue.counts();
      if (executing && !params?.force) throw new Error(`Hay ${executing} run(s) ejecutándose. Usa --force para parar igualmente: se reanudarán al arrancar.`);
      shutdown();
    },
  };
}

/** Run and artifact ids become path segments. */
function safeId(id: string): string {
  if (!/^[\w-][\w.-]*$/.test(id)) throw new Error(`Identificador no válido: «${id}»`);
  return id;
}

/** Never leave the repo: the path comes from an LLM-written artifact. */
function insideRepo(root: string, path: string): string {
  const file = resolve(root, path);
  if (!contains(root, file)) throw new Error(`«${path}» está fuera del repositorio.`);
  return file;
}

function contains(root: string, file: string): boolean {
  const rel = relative(root, file);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

const MAX_TEXT = 512 * 1024;

async function readText(path: string): Promise<{ text: string; truncated: boolean }> {
  const file = await open(path);
  try {
    const { bytesRead, buffer } = await file.read(Buffer.alloc(MAX_TEXT + 1), 0, MAX_TEXT + 1, 0);
    const bytes = buffer.subarray(0, Math.min(bytesRead, MAX_TEXT));
    if (bytes.includes(0)) throw new Error('Es un fichero binario: no se puede mostrar.');
    return { text: bytes.toString('utf8'), truncated: bytesRead > MAX_TEXT };
  } finally {
    await file.close();
  }
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );
