import { appendFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { relocateWorktreePath } from '../migration/state-dir.js';
import type { RunEvent, RunState } from './types.js';

/**
 * Persists runs under `<root>/runs/<runId>/` (root is usually `<repo>/.telar`).
 * state.json is written atomically (tmp + rename); events.ndjson is append-only;
 * artifacts keep previous versions as `<id>.v<N>.json`.
 */
export class RunStore {
  private eventQueue: Promise<void> = Promise.resolve();

  /** `listener` sees every appended event (e.g. to stream agent activity to a UI log). */
  constructor(
    readonly root: string,
    private readonly listener?: (runId: string, event: RunEvent) => void,
  ) {}

  runDir(runId: string): string {
    return join(this.root, 'runs', runId);
  }

  private artifactsDir(runId: string): string {
    return join(this.runDir(runId), 'artifacts');
  }

  async exists(runId: string): Promise<boolean> {
    return readFile(join(this.runDir(runId), 'state.json')).then(() => true, () => false);
  }

  async saveState(state: RunState): Promise<void> {
    const dir = this.runDir(state.runId);
    await mkdir(dir, { recursive: true });
    await writeAtomic(join(dir, 'state.json'), JSON.stringify(state, null, 2) + '\n');
  }

  async loadState(runId: string): Promise<RunState> {
    const text = await readFile(join(this.runDir(runId), 'state.json'), 'utf8').catch(() => {
      throw new Error(`Run "${runId}" not found in ${this.root}`);
    });
    const state = JSON.parse(text) as RunState;
    if (state.worktree) state.worktree.path = relocateWorktreePath(state.worktree.path, basename(this.root));
    return state;
  }

  async listRuns(): Promise<string[]> {
    const entries = await readdir(join(this.root, 'runs'), { withFileTypes: true }).catch(() => []);
    return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
  }

  /** Appends are serialized so fire-and-forget callers (agent events) keep order and never interleave. */
  appendEvent(runId: string, event: Omit<RunEvent, 'at'>): Promise<void> {
    const full = { at: new Date().toISOString(), ...event } as RunEvent;
    const line = JSON.stringify(full) + '\n';
    try {
      this.listener?.(runId, full);
    } catch {
      // a failing listener must never break persistence
    }
    const dir = this.runDir(runId);
    this.eventQueue = this.eventQueue
      .catch(() => undefined)
      .then(async () => {
        await mkdir(dir, { recursive: true });
        await appendFile(join(dir, 'events.ndjson'), line);
      });
    return this.eventQueue;
  }

  async readEvents(runId: string): Promise<RunEvent[]> {
    await this.eventQueue.catch(() => undefined);
    const text = await readFile(join(this.runDir(runId), 'events.ndjson'), 'utf8').catch(() => '');
    return text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as RunEvent);
  }

  /** Saves `<id>.json` + `<id>.md`; an existing `<id>.json` is kept as the next `<id>.v<N>.json`. Returns the new version number. */
  async saveArtifact(runId: string, id: string, json: unknown, markdown: string): Promise<number> {
    const dir = this.artifactsDir(runId);
    await mkdir(dir, { recursive: true });
    const previous = await this.artifactVersions(runId, id);
    const current = join(dir, `${id}.json`);
    const hasCurrent = await readFile(current).then(() => true, () => false);
    if (hasCurrent) await rename(current, join(dir, `${id}.v${previous.length + 1}.json`));
    await writeAtomic(current, JSON.stringify(json, null, 2) + '\n');
    await writeAtomic(join(dir, `${id}.md`), markdown);
    return previous.length + (hasCurrent ? 2 : 1);
  }

  async loadArtifact(runId: string, id: string, version?: number): Promise<unknown> {
    const file = version ? `${id}.v${version}.json` : `${id}.json`;
    return JSON.parse(await readFile(join(this.artifactsDir(runId), file), 'utf8'));
  }

  async loadArtifactMarkdown(runId: string, id: string): Promise<string | undefined> {
    return readFile(join(this.artifactsDir(runId), `${id}.md`), 'utf8').catch(() => undefined);
  }

  artifactPath(runId: string, id: string, ext: 'json' | 'md'): string {
    return join(this.artifactsDir(runId), `${id}.${ext}`);
  }

  async hasArtifact(runId: string, id: string): Promise<boolean> {
    return readFile(join(this.artifactsDir(runId), `${id}.json`)).then(() => true, () => false);
  }

  /** Archived version numbers, ascending (the live `<id>.json` is not included). */
  async artifactVersions(runId: string, id: string): Promise<number[]> {
    const files = await readdir(this.artifactsDir(runId)).catch(() => [] as string[]);
    const re = new RegExp(`^${escape(id)}\\.v(\\d+)\\.json$`);
    return files.flatMap((f) => (re.exec(f) ? [Number(re.exec(f)![1])] : [])).sort((a, b) => a - b);
  }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function writeAtomic(file: string, content: string): Promise<void> {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, content, 'utf8');
  // On Windows rename can fail transiently (EPERM/EBUSY) while another process (AV, indexer) holds the file.
  for (let i = 0; ; i++) {
    try {
      await rename(tmp, file);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 4 || (code !== 'EPERM' && code !== 'EBUSY')) throw e;
      await new Promise((r) => setTimeout(r, 20 * (i + 1)));
    }
  }
}
