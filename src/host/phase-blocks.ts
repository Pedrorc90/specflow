import type { Phase, Workflow } from '../core/index.js';
import type { PhaseBlock } from '../shared/protocol.js';

/** Order of the palette, as in the mockup. */
const KINDS = ['interview', 'generate', 'plan', 'implement', 'command', 'review', 'digest'];

/**
 * The palette's blocks are the phases of the workflows the repo already has: copying a real phase
 * gives a new one that is valid from the start (agent, schema, gate and views that go together).
 */
export function phaseBlocks(workflows: Workflow[]): (PhaseBlock & { phase: Phase })[] {
  return workflows
    .flatMap((w) => w.phases.map((phase) => ({ key: `${w.id}/${phase.id}`, kind: phase.kind, name: phase.name, workflowName: w.name, phase })))
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.workflowName.localeCompare(b.workflowName));
}
