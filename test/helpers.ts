import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeRuntime, type AgentRequest, type AgentResult, type AgentRuntime } from '../src/core/index.js';

export const ASSETS = fileURLToPath(new URL('..', import.meta.url));

/** A repo workflow with a human gate after each of its two phases and no code phases. */
export const MINI = `id: mini
version: 1
name: Mini
run_naming: "{{input.slug}}"
phases:
  - id: capture
    name: Captura
    kind: interview
    agent: { role: interviewer }
    output: { artifact: capture, schema: capture }
    gate: { type: human }
  - id: requirements
    name: Requisitos
    kind: generate
    agent: { role: requirements-writer }
    inputs: [capture]
    output: { artifact: requirements, schema: requirements }
    gate: { type: human }
`;

export class Sandbox {
  private constructor(readonly dir: string) {}

  static async create(): Promise<Sandbox> {
    return new Sandbox(await realpath(await mkdtemp(join(tmpdir(), 'telar-test-'))));
  }

  /** A fresh TELAR_HOME. */
  get home(): string {
    return join(this.dir, 'home');
  }

  /** Git repo with one commit, the MINI workflow and an `npm test` that passes. */
  async repo(name: string): Promise<string> {
    const path = join(this.dir, name);
    await mkdir(join(path, '.telar', 'workflows'), { recursive: true });
    await writeFile(join(path, '.telar', 'workflows', 'mini.yaml'), MINI);
    await writeFile(join(path, 'package.json'), JSON.stringify({ name, version: '0.0.0', private: true, scripts: { test: 'node -e "process.exit(0)"' } }));
    await writeFile(join(path, '.gitignore'), 'node_modules/\n');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: path, stdio: 'ignore' });
    git('init', '-q');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-q', '-m', 'init');
    return path;
  }

  remove(): Promise<void> {
    return rm(this.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** Fake agents that do not answer until `release()`. */
export class HeldRuntime implements AgentRuntime {
  readonly started: string[] = [];
  private readonly inner = new FakeRuntime();
  private open!: () => void;
  private readonly gate = new Promise<void>((resolve) => (this.open = resolve));

  async run(req: AgentRequest): Promise<AgentResult> {
    this.started.push(req.runId);
    await this.gate;
    return this.inner.run(req);
  }

  release(): void {
    this.open();
  }
}

export async function until<T>(probe: () => T | Promise<T>, timeoutMs = 10_000): Promise<NonNullable<Awaited<T>>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value as NonNullable<Awaited<T>>;
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${probe}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
