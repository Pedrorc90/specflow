import type { RepoSummary, RunSummary } from '../shared/protocol.js';

const STATUS: Record<RunSummary['status'], string> = {
  running: '● trabajando',
  queued: '… en cola',
  awaiting_gate: '⏸ espera',
  paused: '‖ pausado',
  done: '✓ terminado',
  failed: '✕ fallido',
  cancelled: '– cancelado',
};

const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });

/** `phase:design` → «fase Diseño», `task:4` → «tarea 4». */
export function gateText(run: RunSummary): string {
  if (!run.pendingGate) return '';
  const [kind, id] = (run.pendingGate.subject ?? '').split(':');
  const what = kind === 'task' ? `tarea ${id}` : `fase ${run.currentPhase.name}`;
  return run.pendingGate.reason ? `${what} (${run.pendingGate.reason})` : what;
}

export function runsTable(runs: RunSummary[]): string {
  if (!runs.length) return 'No hay runs.';
  return table(
    ['RUN', 'REPO', 'WORKFLOW', 'FASE', 'ESTADO', 'GATE PENDIENTE', 'COSTE'],
    runs.map((r) => [r.runId, r.repo.id, r.workflow.name, r.currentPhase.name, STATUS[r.status], gateText(r), eur.format(r.costEur)]),
  );
}

export function reposTable(repos: RepoSummary[]): string {
  if (!repos.length) return 'No hay repos registrados. Añade uno con: telar repos add <ruta>';
  return table(
    ['ID', 'NOMBRE', 'RUTA'],
    repos.map((r) => [r.id, r.name, r.available ? r.path : `${r.path}  ⚠ no existe`]),
  );
}

function table(head: string[], rows: string[][]): string {
  const all = [head, ...rows.map((r) => r.map((c) => c.replace(/\s+/g, ' ')))];
  const widths = head.map((_, i) => Math.max(...all.map((r) => r[i]!.length)));
  return all.map((r) => r.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd()).join('\n');
}
