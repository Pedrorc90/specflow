import type { RunState, Workflow } from '../core/index.js';
import type { RunSummary, WorkflowSummary } from '../shared/protocol.js';
import type { RepoEntry } from './config.js';
import type { Telar } from './repo-hub.js';
import type { RunQueue } from './run-queue.js';

/** state.json only knows `running`; whether the run is really executing is the queue's business. */
function visibleStatus(s: RunState, repoId: string, queue: RunQueue): RunSummary['status'] {
  if (s.status !== 'running') return s.status;
  const turn = queue.stateOf({ repoId, runId: s.runId });
  if (turn) return turn.state === 'executing' ? 'running' : 'queued';
  return queue.isPreparing(repoId) ? 'queued' : 'paused';
}

/** Phase names come from the run's workflow when it is still registered; ids are the fallback. */
export function toRunSummary(s: RunState, repo: RepoEntry, core: Telar, queue: RunQueue, snapshot?: Workflow): RunSummary {
  let workflow = snapshot;
  try {
    workflow ??= core.registry.get(s.workflow.id).workflow;
  } catch {
    workflow = undefined;
  }
  const nameOf = (id: string) => workflow?.phases.find((p) => p.id === id)?.name ?? id;
  const pending = s.phases[s.currentPhase]?.pendingGate;
  return {
    repo: { id: repo.id, name: repo.name },
    runId: s.runId,
    title: s.title,
    workflow: { id: s.workflow.id, name: workflow?.name ?? s.workflow.id, version: s.workflow.version },
    status: visibleStatus(s, repo.id, queue),
    currentPhase: { id: s.currentPhase, name: nameOf(s.currentPhase) },
    phases: Object.entries(s.phases).map(([id, p]) => ({ id, name: nameOf(id), status: p.status })),
    pendingGate: s.status === 'awaiting_gate' && pending ? { type: pending.type, subject: pending.subject, reason: pending.reason } : undefined,
    costEur: s.usage.costEur,
    updatedAt: s.updatedAt,
    ...(s.test ? { test: true } : {}),
    ...(s.project?.tests.length ? { testGlobs: s.project.tests } : {}),
  };
}

/** Workflows do not declare their inputs: they are the `{{input.x}}` used to name the run. */
export function workflowInputs(workflow: Workflow): string[] {
  return [...new Set([...workflow.run_naming.matchAll(/\{\{\s*input\.(\w+)\s*\}\}/g)].map((m) => m[1]!))];
}

export function toWorkflowSummary(w: Workflow): WorkflowSummary {
  return {
    id: w.id,
    name: w.name,
    version: w.version,
    description: w.description,
    phases: w.phases.map((p) => ({ id: p.id, name: p.name })),
    inputs: workflowInputs(w),
  };
}
