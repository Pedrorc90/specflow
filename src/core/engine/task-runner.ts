import type { Task } from '../spec/coverage.js';
import { taskLayers } from '../spec/coverage.js';
import type { PhaseState, TaskState } from '../store/types.js';
import type { Phase } from '../workflow/schema.js';

/** Fix-up tasks get ids from here on, so they never collide with planned ones. */
const FIXUP_BASE = 1000;

/** An implement phase is driven task by task when it consumes the planned tasks and reports an implementation. */
export function isTaskPhase(phase: Phase): boolean {
  return phase.kind === 'implement' && phase.inputs.includes('tasks') && phase.output.schema === 'implementation';
}

export type NextTask = { task: Task } | { blocked: Task[] } | undefined;

/**
 * Next task to run in dependency order: one interrupted mid-run first, then the first pending one whose
 * dependencies are all done or discarded. `blocked` when work remains but nothing can start (cycle, bad id).
 */
export function nextTask(plan: Task[], states: Record<string, TaskState>): NextTask {
  const all = [...plan, ...fixupTasks(states)];
  const status = (id: number) => states[String(id)]?.status ?? 'pending';
  const settled = (id: number) => status(id) === 'done' || status(id) === 'discarded';
  if (all.some((t) => status(t.id) === 'review')) return undefined; // a task is waiting for the human

  const { layers, blocked } = taskLayers(all);
  const ordered = layers.flat();
  const running = ordered.find((t) => status(t.id) === 'running');
  if (running) return { task: running };
  const ready = ordered.find((t) => status(t.id) === 'pending' && t.dependsOn.every(settled));
  if (ready) return { task: ready };
  const left = [...ordered, ...blocked].filter((t) => !settled(t.id));
  return left.length ? { blocked: left } : undefined;
}

/** Turns phase-level feedback (failed gate, human change request) into a new task once the plan is finished. */
export function addFixupTask(ps: PhaseState, feedback: string): Task {
  const states = (ps.tasks ??= {});
  const id = FIXUP_BASE + fixupTasks(states).length + 1;
  const firstLine = feedback.split('\n').find((l) => l.trim()) ?? 'feedback';
  states[String(id)] = {
    status: 'pending',
    attempts: 0,
    feedback,
    fixup: { title: `Corregir: ${firstLine.slice(0, 80)}`, acceptance: ['Lo señalado en el feedback queda resuelto', 'La gate de la fase pasa'] },
  };
  return fixupTasks(states).at(-1)!;
}

function fixupTasks(states: Record<string, TaskState>): Task[] {
  return Object.entries(states)
    .filter(([, s]) => s.fixup)
    .map(([id, s]) => ({ id: Number(id), title: s.fixup!.title, requirements: [], components: [], dependsOn: [], acceptance: s.fixup!.acceptance }))
    .sort((a, b) => a.id - b.id);
}

/** The `implementation` artifact, composed by the engine from task states (reports + git), never written by the LLM. */
export function composeImplementation(plan: Task[], states: Record<string, TaskState>) {
  return {
    schema: 'implementation@1',
    tasks: [...plan, ...fixupTasks(states)].map((t) => {
      const s = states[String(t.id)];
      return {
        id: t.id,
        status: s?.status ?? 'pending',
        files: s?.files ?? [],
        acceptanceMet: s?.report?.acceptanceMet ?? 0,
        acceptanceTotal: s?.report?.acceptanceTotal ?? t.acceptance.length,
        tests: s?.report?.tests ?? { passed: 0, failed: 0 },
        deviations: s?.report?.deviations ?? [],
      };
    }),
  };
}
