import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { prMarkdown, type DigestArtifact } from '../core/spec/digest.js';
import type { RpcHandlers, RunSummary } from '../shared/protocol.js';
import { MIN_DESCRIPTION } from '../shared/constants.js';
import type { EditorPort } from './editor-port.js';
import type { RepoHub } from './repo-hub.js';
import type { RunQueue } from './run-queue.js';
import { toRunSummary, toWorkflowSummary, workflowInputs } from './run-summary.js';

export interface HandlerDeps {
  hub: RepoHub;
  queue: RunQueue;
  /** The editor of the client these handlers answer to. */
  editor: EditorPort;
  weeklyBudgetEur?: number;
  shutdown(): void;
}

/** Telar's RPC surface, independent of the transport and of any editor. */
export function createHandlers({ hub, queue, editor, weeklyBudgetEur, shutdown }: HandlerDeps): RpcHandlers {
  const runsOf = async (repoId: string): Promise<RunSummary[]> => {
    const [core, states] = await Promise.all([hub.get(repoId), hub.runs(repoId)]);
    return states.map((s) => toRunSummary(s, hub.entry(repoId), core, queue));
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
    newRun: async ({ repoId, workflowId, input, description }) => {
      const core = await hub.get(repoId);
      const keys = workflowInputs(core.registry.get(workflowId).workflow);
      const given = input ?? {};
      const missing = keys.filter((k) => !given[k]?.trim());
      if (missing.length) throw new Error(`Faltan datos del workflow «${workflowId}»: ${missing.join(', ')}`);
      const unknown = Object.keys(given).filter((k) => !keys.includes(k));
      if (unknown.length) throw new Error(`El workflow «${workflowId}» no usa: ${unknown.join(', ')} (admite: ${keys.join(', ') || 'ninguno'})`);
      if ((description ?? '').trim().length < MIN_DESCRIPTION) throw new Error('La descripción es obligatoria: escribe al menos una frase.');
      const values = Object.fromEntries(keys.map((k) => [k, given[k]!.trim()]));
      return queue.prepare(repoId, async () => {
        const run = await core.engine.create(workflowId, { ...values, description: description.trim() });
        queue.enqueue({ repoId, runId: run.runId });
        return run.runId;
      });
    },
    getConfig: async () => ({ weeklyBudgetEur: weeklyBudgetEur || undefined }),

    getRun: async ({ repoId, runId }) => {
      const core = await hub.get(repoId);
      const [state, workflow] = await Promise.all([core.store.loadState(safeId(runId)), core.engine.getWorkflow(runId)]);
      return {
        summary: toRunSummary(state, hub.entry(repoId), core, queue, workflow),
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
      editor.notify('info', 'Descripción del PR copiada al portapapeles.');
    },
    getTaskDiff: async ({ repoId, runId, taskId }) => {
      const core = await hub.get(repoId);
      const state = await core.store.loadState(safeId(runId));
      const ts = Object.values(state.phases).find((p) => p.tasks?.[String(taskId)])?.tasks?.[String(taskId)];
      if (!core.worktrees || !state.worktree || !ts?.base || !ts.commit) return null;
      return {
        diff: await core.worktrees.diff(state.worktree, ts.base, ts.commit),
        worktreePath: state.worktree.path,
        base: ts.base,
        commit: ts.commit,
      };
    },

    openArtifact: async ({ repoId, runId, artifact }) => {
      const { store } = await hub.get(repoId);
      await editor.openArtifact(store.artifactPath(safeId(runId), safeId(artifact), 'md'));
    },
    openFile: async ({ repoId, path, line }) => {
      const file = insideRepo(hub.entry(repoId).path, path);
      if (!(await exists(file))) return editor.notify('info', `«${path}» todavía no existe (lo creará la implementación).`);
      await editor.openFile(file, line);
    },
    listContext: async ({ repoId }) => (await hub.get(repoId)).context.list(),
    openContext: async ({ repoId, file }) => {
      const path = (await hub.get(repoId)).context.path(file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, '', { flag: 'a' }); // creates it empty if missing
      await editor.openContext(path);
    },
    appendContext: ({ repoId, file, text }) =>
      reported(async () => {
        const { context } = await hub.get(repoId);
        await queue.prepare(repoId, () => context.append(file, text));
        editor.notify('info', `Añadido a ${relative(hub.entry(repoId).path, context.path(file)).split(sep).join('/')}.`);
      }),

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
  const rel = relative(root, file);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`«${path}» está fuera del repositorio.`);
  return file;
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );
