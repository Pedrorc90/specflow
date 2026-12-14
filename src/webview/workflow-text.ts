import type { PhaseHistory, WorkflowPhase } from '../shared/protocol';
import { formatEur } from './components/ui';

/** One-line gate under a phase card, as in the mockup. */
export function gateLabel(gate: WorkflowPhase['gate']): string {
  switch (gate.type) {
    case 'human':
      return gate.auto_if ? 'gate: humano (auto)' : 'gate: humano';
    case 'command':
      return gate.expect_fail ? 'gate: el test falla' : 'gate: comando';
    case 'eval':
      return `gate: eval ≥ ${gate.threshold ?? '?'}`;
    case 'agent-review':
      return 'gate: otro agente';
    default:
      return 'sin gate';
  }
}

/** The gate spelled out, for the phase panel. */
export function gateDescription(gate: WorkflowPhase['gate']): string {
  switch (gate.type) {
    case 'human':
      return gate.auto_if ? `Aprobación humana · se salta si ${gate.auto_if}` : 'Aprobación humana';
    case 'command':
      return `${gate.expect_fail ? 'Debe fallar' : 'Debe pasar'}: ${gate.command ?? ''}`;
    case 'eval':
      return `Eval de calidad ≥ ${gate.threshold ?? '?'}${gate.rubric ? ` · ${gate.rubric}` : ''}`;
    case 'agent-review':
      return 'Revisión por otro agente';
    default:
      return 'Sin gate: pasa al terminar';
  }
}

/** «8 aprobadas · 2 corregidas · 0,20 € media». */
export function historyText(h?: PhaseHistory): string {
  if (!h?.executions) return 'Aún no se ha ejecutado en este repo.';
  const parts = [`${h.approved} ${h.approved === 1 ? 'aprobada' : 'aprobadas'}`, `${h.corrected} ${h.corrected === 1 ? 'corregida' : 'corregidas'}`];
  if (h.avgCostEur !== undefined) parts.push(`${formatEur(h.avgCostEur)} media`);
  return parts.join(' · ');
}
