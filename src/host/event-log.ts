import type { RunEvent } from '../core/index.js';

/** One readable line per event for the agents' log; undefined for events that are noise there. */
export function formatEvent(repoId: string, runId: string, e: RunEvent): string | undefined {
  const where = [repoId, runId, e.phase].filter(Boolean).join(' · ');
  const detail = describe(e);
  return detail && `[${e.at.slice(11, 19)}] ${where}  ${detail}`;
}

function describe(e: RunEvent): string | undefined {
  switch (e.type) {
    case 'agent.tool_call': {
      const input = e.input as Record<string, unknown> | undefined;
      const arg = input?.command ?? input?.file_path ?? input?.pattern ?? input?.path ?? '';
      return `🔧 ${String(e.tool)} ${String(arg)}`.trim();
    }
    case 'agent.step':
      return `💬 ${String(e.text).replace(/\s+/g, ' ').slice(0, 200)}`;
    case 'agent.permission_denied':
      return `⛔ denegado ${String(e.tool)} ${JSON.stringify(e.input ?? '')}`;
    case 'agent.warning':
      return `⚠ ${String(e.text)}`;
    case 'agent.tokens':
      return undefined; // folded into phase cost
    case 'agent.started':
      return `▶ agente (intento ${String(e.attempt)}, ${String(e.model)})`;
    case 'agent.failed':
      return `✕ ${String(e.error)}`;
    case 'artifact.invalid':
      return `✕ salida inválida: ${(e.errors as string[]).join('; ')}`;
    case 'artifact.saved':
      return `✓ ${String(e.artifact)} v${String(e.version)}`;
    case 'gate.evaluated':
      return `⏸ gate ${String(e.gate)} → ${String(e.result)}${e.reason ? ` (${String(e.reason).split('\n')[0]})` : ''}`;
    default:
      return e.type.startsWith('run.') || e.type.startsWith('phase.') ? `· ${e.type}${e.reason ? `: ${String(e.reason)}` : ''}` : undefined;
  }
}
