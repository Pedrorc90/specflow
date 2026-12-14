import { execFile } from 'node:child_process';
import { watch, type FSWatcher } from 'node:fs';
import { mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, relative } from 'node:path';
import { createTelar, type AgentRuntime, type RunEvent, type RunState } from '../core/index.js';
import { slugify } from '../core/engine/run-engine.js';
import type { RepoSummary } from '../shared/protocol.js';
import { saveRepos, type RepoEntry } from './config.js';

export type Telar = Awaited<ReturnType<typeof createTelar>>;

/** Folder with the files shipped with Telar: workflows/, prompts/, templates/, dist/webview/. */
export type AssetsRoot = string;

export interface RepoHubOptions {
  home: string;
  repos: RepoEntry[];
  assets: AssetsRoot;
  runtime: AgentRuntime;
  /** Runtime of test runs of workflow drafts (`runtime: fake` in practice). */
  testRuntime?: AgentRuntime;
  /** Something in the repo's runs changed (engine, queue or another process). Coalesced. */
  onChange?(repoId: string): void;
  onEvent?(repoId: string, runId: string, event: RunEvent): void;
  /** A workflow of the repo could not be loaded. */
  onProblem?(repoId: string, problem: string): void;
  /** How often the runs are polled as a backup of the watcher (default 2 s). */
  pollMs?: number;
  /** `false` leaves only the poll (tests, to prove it alone). */
  fsWatch?: boolean;
}

/** The registered repos and their core instances, created on demand. */
export class RepoHub {
  private readonly repos: RepoEntry[];
  private readonly instances = new Map<string, { workflows: string; telar: Promise<Telar> }>();
  private readonly watchers = new Map<string, FSWatcher>();
  /** Backup of the watcher: on Linux, Node's recursive watch loses a file once it is replaced by a rename. */
  private readonly pollers = new Map<string, { timer: NodeJS.Timeout; last?: string }>();
  private readonly notifying = new Map<string, NodeJS.Timeout>();
  private adding: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: RepoHubOptions) {
    this.repos = [...options.repos];
  }

  async list(): Promise<RepoSummary[]> {
    return Promise.all(this.repos.map(summary));
  }

  entry(repoId: string): RepoEntry {
    const repo = this.repos.find((r) => r.id === repoId);
    if (!repo) throw new Error(`No hay ningún repo «${repoId}» registrado.`);
    return repo;
  }

  add(path: string, name?: string): Promise<RepoSummary> {
    const added = this.adding.then(() => this.addNow(path, name));
    this.adding = added.catch(() => undefined);
    return added;
  }

  private async addNow(path: string, name?: string): Promise<RepoSummary> {
    if (!isAbsolute(path)) throw new Error(`La ruta del repo debe ser absoluta: «${path}»`);
    const root = await canonical(path).catch(() => {
      throw new Error(`No existe la carpeta «${path}».`);
    });
    const top = await gitRoot(root);
    if (!top) throw new Error(`«${root}» no es un repositorio git.`);
    if (!samePath(top, root)) throw new Error(`«${root}» está dentro de un repositorio: registra su raíz, «${top}».`);

    const existing = this.repos.find((r) => samePath(r.path, root));
    if (existing) return summary(existing);

    const label = name?.trim() || basename(root);
    const base = slugify(label);
    let id = base;
    for (let n = 2; this.repos.some((r) => r.id === id); n++) id = `${base}-${n}`;
    const repo: RepoEntry = { id, path: root, name: label };
    await mkdir(join(root, '.telar', 'runs'), { recursive: true }); // so it can be watched from the start
    await saveRepos(this.options.home, [...this.repos, repo]);
    this.repos.push(repo);
    this.changed(id);
    return summary(repo);
  }

  remove(repoId: string): Promise<void> {
    const removed = this.adding.then(async () => {
      const repo = this.entry(repoId);
      await saveRepos(this.options.home, this.repos.filter((r) => r !== repo));
      this.repos.splice(this.repos.indexOf(repo), 1);
      this.instances.delete(repoId);
      this.unwatch(repoId);
      clearInterval(this.pollers.get(repoId)?.timer);
      this.pollers.delete(repoId);
      this.changed(repoId);
    });
    this.adding = removed.catch(() => undefined);
    return removed;
  }

  /** The repo's core. Rebuilt when its project workflows change, so a long-lived server sees the edits. */
  async get(repoId: string): Promise<Telar> {
    const repo = this.entry(repoId);
    if (!(await isDirectory(repo.path))) throw new Error(`La carpeta del repo «${repo.name}» ya no existe: ${repo.path}`);
    this.watch(repo);
    const workflows = await fingerprint(join(repo.path, '.telar', 'workflows'));
    const current = this.instances.get(repoId);
    if (current?.workflows === workflows) return current.telar;
    const { assets, runtime, testRuntime, onEvent } = this.options;
    const telar = createTelar({
      repoRoot: repo.path,
      bundledWorkflowsDir: join(assets, 'workflows'),
      bundledPromptsDir: join(assets, 'prompts'),
      bundledTemplatesDir: join(assets, 'templates'),
      runtime,
      testRuntime,
      onChange: () => this.changed(repoId),
      onEvent: (runId, event) => onEvent?.(repoId, runId, event),
    });
    this.instances.set(repoId, { workflows, telar });
    telar.then(
      ({ registry }) => registry.problems.forEach((p) => this.options.onProblem?.(repoId, `${p.source}: ${p.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`)),
      () => this.instances.delete(repoId),
    );
    return telar;
  }

  /** Every readable run of the repo; one corrupt state.json must not hide the others. */
  async runs(repoId: string, onProblem?: (runId: string, e: Error) => void): Promise<RunState[]> {
    const { store } = await this.get(repoId);
    const states = await Promise.all(
      (await store.listRuns()).map(async (runId) => {
        for (let attempt = 1; ; attempt++) {
          try {
            return await store.loadState(runId);
          } catch (e) {
            // On Windows a read can fail while state.json is being replaced.
            if (attempt < 3) await new Promise((r) => setTimeout(r, 20 * attempt));
            else {
              onProblem?.(runId, e as Error);
              return undefined;
            }
          }
        }
      }),
    );
    return states.filter((s) => s !== undefined);
  }

  /** Announces a change, merging bursts (engine + file watcher + queue report the same transition). */
  changed(repoId: string): void {
    if (this.notifying.has(repoId)) return;
    this.notifying.set(
      repoId,
      setTimeout(() => {
        this.notifying.delete(repoId);
        this.options.onChange?.(repoId);
      }, 50),
    );
  }

  close(): void {
    for (const id of [...this.watchers.keys()]) this.unwatch(id);
    for (const p of this.pollers.values()) clearInterval(p.timer);
    this.pollers.clear();
    for (const t of this.notifying.values()) clearTimeout(t);
    this.notifying.clear();
  }

  /** Runs edited by someone else (git pull, by hand) also refresh the clients. */
  private watch(repo: RepoEntry): void {
    this.poll(repo);
    if (this.options.fsWatch === false || this.watchers.has(repo.id)) return;
    try {
      const watcher = watch(join(repo.path, '.telar', 'runs'), { recursive: true }, (_, file) => {
        if (file && basename(file) === 'state.json') this.changed(repo.id);
      });
      watcher.on('error', () => this.unwatch(repo.id)); // folder deleted: the next get() tries again
      this.watchers.set(repo.id, watcher);
    } catch {
      // no runs folder yet; the next get() tries again
    }
  }

  private unwatch(repoId: string): void {
    this.watchers.get(repoId)?.close();
    this.watchers.delete(repoId);
  }

  /**
   * Every `pollMs`, the mtime and size of each `runs/<id>/state.json`; any difference with the last look is a change.
   * Runs alongside the watcher on every platform: the watcher is fast where it works, the poll is never silent.
   */
  private poll(repo: RepoEntry): void {
    if (this.pollers.has(repo.id)) return;
    const runs = join(repo.path, '.telar', 'runs');
    let busy = false; // a slow look must not finish after the next one and undo it
    const look = () => {
      if (busy) return;
      busy = true;
      void runsSignature(runs)
        .then((sig) => {
          if (poller.last !== undefined && sig !== poller.last && this.pollers.get(repo.id) === poller) this.changed(repo.id);
          poller.last = sig;
        })
        .finally(() => (busy = false));
    };
    const poller: { timer: NodeJS.Timeout; last?: string } = { timer: setInterval(look, this.options.pollMs ?? 2000) };
    look(); // the baseline: what is there now is not a change
    poller.timer.unref();
    this.pollers.set(repo.id, poller);
  }
}

/** `<runId>:<mtime>:<size>` of every state.json, sorted; empty without a runs folder. */
async function runsSignature(runs: string): Promise<string> {
  const ids = await readdir(runs).catch(() => [] as string[]);
  const parts = await Promise.all(
    ids.sort().map((id) => stat(join(runs, id, 'state.json')).then((s) => `${id}:${s.mtimeMs}:${s.size}`, () => '')),
  );
  return parts.filter(Boolean).join('|');
}

async function summary(repo: RepoEntry): Promise<RepoSummary> {
  return { ...repo, available: await isDirectory(repo.path) };
}

const isDirectory = (path: string) =>
  stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  );

/** Real path with the casing on disk, so `e:\dev\x` and `E:\dev\X` are the same repo. */
const canonical = (path: string) => realpath(path);

export function samePath(a: string, b: string): boolean {
  return relative(a, b) === ''; // case-insensitive on Windows
}

function gitRoot(cwd: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile('git', ['rev-parse', '--show-toplevel'], { cwd, windowsHide: true }, (error, stdout) => {
      if (error) resolve(undefined);
      else canonical(stdout.trim()).then(resolve, () => resolve(undefined));
    });
  });
}

async function fingerprint(dir: string): Promise<string> {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => /\.ya?ml$/.test(f)).sort();
  const parts = await Promise.all(files.map(async (f) => `${f}:${await stat(join(dir, f)).then((s) => `${s.mtimeMs}:${s.size}`, () => '')}`));
  return parts.join('|');
}
