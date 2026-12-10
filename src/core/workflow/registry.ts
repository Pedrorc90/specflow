import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadWorkflow, type LoadOptions, type WorkflowIssue } from './loader.js';
import type { Workflow } from './schema.js';

export interface RegisteredWorkflow {
  workflow: Workflow;
  source: string;
  yaml: string;
}

export interface RegistryProblem {
  source: string;
  errors: WorkflowIssue[];
}

/** Loads bundled workflows, then project workflows (same id overrides the bundled one). */
export class WorkflowRegistry {
  private readonly byId = new Map<string, RegisteredWorkflow>();
  readonly problems: RegistryProblem[] = [];
  readonly warnings: RegistryProblem[] = [];

  constructor(private readonly options: LoadOptions = {}) {}

  async loadDir(dir: string): Promise<this> {
    const files = await readdir(dir).catch(() => [] as string[]);
    for (const file of files.filter((f) => /\.ya?ml$/.test(f)).sort()) {
      const source = join(dir, file);
      this.add(await readFile(source, 'utf8'), source);
    }
    return this;
  }

  add(yaml: string, source: string): boolean {
    const r = loadWorkflow(yaml, this.options);
    if (r.warnings.length) this.warnings.push({ source, errors: r.warnings });
    if (!r.ok) {
      this.problems.push({ source, errors: r.errors });
      return false;
    }
    this.byId.set(r.workflow.id, { workflow: r.workflow, source, yaml });
    return true;
  }

  get(id: string): RegisteredWorkflow {
    const wf = this.byId.get(id);
    if (!wf) throw new Error(`Unknown workflow "${id}". Available: ${[...this.byId.keys()].join(', ') || '(none)'}`);
    return wf;
  }

  list(): Workflow[] {
    return [...this.byId.values()].map((r) => r.workflow);
  }
}
