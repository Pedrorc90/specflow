export interface RunRef {
  repoId: string;
  runId: string;
}

export type QueueState = { state: 'executing' } | { state: 'queued'; position: number };

export interface RunQueueOptions {
  /** Runs executing at the same time, across every repo. */
  max: number;
  /** Runs the engine until the run stops (gate, pause, end). */
  execute(run: RunRef): Promise<void>;
  onChange?(run: RunRef): void;
  onError?(run: RunRef, error: Error): void;
}

const same = (a: RunRef, b: RunRef) => a.repoId === b.repoId && a.runId === b.runId;

/**
 * Decides which runs execute: at most `max` at once and one per repo, first come first served (a run whose
 * repo is busy does not block the ones behind it). Lives in memory: after a restart it is rebuilt from the
 * runs whose state.json says `running`.
 */
export class RunQueue {
  private readonly waiting: RunRef[] = [];
  private readonly executing: RunRef[] = [];
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly preparing = new Map<string, number>();

  constructor(private readonly options: RunQueueOptions) {}

  enqueue(run: RunRef): void {
    // Not deduplicated against `executing`: a gate can be resolved just before its step() returns,
    // and that decision needs another turn.
    if (!this.waiting.some((w) => same(w, run))) this.waiting.push(run);
    this.options.onChange?.(run);
    this.pump();
  }

  /**
   * Serializes the short state changes of a repo's runs (create, resolve a gate, close…), so two clients can
   * never apply a decision to the same gate. Independent of execution: it never waits for an agent.
   */
  prepare<T>(repoId: string, change: () => Promise<T>): Promise<T> {
    this.preparing.set(repoId, (this.preparing.get(repoId) ?? 0) + 1);
    const result = (this.locks.get(repoId) ?? Promise.resolve()).then(change);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this.locks.set(repoId, settled);
    void settled.then(() => this.preparing.set(repoId, this.preparing.get(repoId)! - 1));
    return result;
  }

  stateOf(run: RunRef): QueueState | undefined {
    if (this.executing.some((r) => same(r, run))) return { state: 'executing' };
    const index = this.waiting.findIndex((r) => same(r, run));
    return index < 0 ? undefined : { state: 'queued', position: index + 1 };
  }

  /** A change in this repo is half-way: a `running` state on disk may be about to be queued. */
  isPreparing(repoId: string): boolean {
    return (this.preparing.get(repoId) ?? 0) > 0;
  }

  isBusy(repoId: string): boolean {
    return this.isPreparing(repoId) || [...this.executing, ...this.waiting].some((r) => r.repoId === repoId);
  }

  counts(): { executing: number; queued: number } {
    return { executing: this.executing.length, queued: this.waiting.length };
  }

  /** Starts nothing else; what is executing is left alone. */
  stop(): void {
    this.waiting.length = 0;
  }

  private pump(): void {
    while (this.executing.length < this.options.max) {
      const index = this.waiting.findIndex((w) => !this.executing.some((r) => r.repoId === w.repoId));
      if (index < 0) return;
      const run = this.waiting.splice(index, 1)[0]!;
      this.executing.push(run);
      void this.run(run);
    }
  }

  private async run(run: RunRef): Promise<void> {
    this.options.onChange?.(run);
    try {
      await this.options.execute(run);
    } catch (e) {
      this.options.onError?.(run, e as Error);
    }
    this.executing.splice(this.executing.indexOf(run), 1);
    this.options.onChange?.(run);
    this.pump();
  }
}
