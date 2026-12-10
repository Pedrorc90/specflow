import { useState } from 'react';
import type { PhaseDetail, RunDetail } from '../../shared/protocol';
import { call } from '../rpc';

/** Actions for the run's pending gate. Always acts on the current phase, whichever phase is being viewed. */
export function GateBar({ run, onToggleMarkdown, markdown }: { run: RunDetail; onToggleMarkdown?: () => void; markdown: boolean }) {
  const [mode, setMode] = useState<'idle' | 'changes' | 'sent'>('idle');
  const [note, setNote] = useState('');
  const { summary, phases } = run;
  const index = phases.findIndex((p) => p.id === summary.currentPhase.id);
  const next: PhaseDetail | undefined = phases[index + 1];
  const passed = phases.filter((p) => p.status === 'passed').length;

  const send = (decision: 'approve' | 'request_changes') => {
    setMode('sent');
    void call('resolveGate', { runId: summary.runId, decision, note: decision === 'request_changes' ? note : undefined });
    setNote('');
  };

  return (
    <div className="gatebar">
      <span className="muted small">
        {passed} de {phases.length} fases
      </span>
      {onToggleMarkdown && (
        <button type="button" className="secondary small-btn" aria-pressed={markdown} onClick={onToggleMarkdown}>
          {markdown ? 'Ver visual' : 'Ver markdown'}
        </button>
      )}
      {summary.status === 'awaiting_gate' && mode !== 'sent' && (
        <>
          <button type="button" className="secondary small-btn" aria-expanded={mode === 'changes'} onClick={() => setMode(mode === 'changes' ? 'idle' : 'changes')}>
            Pedir cambios
          </button>
          <button type="button" className="primary small-btn" onClick={() => send('approve')}>
            {next ? `Aprobar → ${next.name}` : 'Aprobar y cerrar'}
          </button>
        </>
      )}
      {summary.status === 'paused' && (
        <button type="button" className="primary small-btn" onClick={() => void call('resumeRun', { runId: summary.runId })}>
          Reanudar
        </button>
      )}
      {mode === 'changes' && summary.status === 'awaiting_gate' && (
        <form
          className="changes-popover card"
          onSubmit={(e) => {
            e.preventDefault();
            send('request_changes');
          }}
        >
          <label htmlFor="changes-note" className="small strong">
            ¿Qué debe cambiar en «{summary.currentPhase.name}»?
          </label>
          <textarea id="changes-note" autoFocus rows={5} value={note} onChange={(e) => setNote(e.target.value)} placeholder="El agente rehará la fase con esta nota como feedback." />
          <div className="row">
            <span className="grow" />
            <button type="button" className="secondary small-btn" onClick={() => setMode('idle')}>
              Cancelar
            </button>
            <button type="submit" className="primary small-btn" disabled={!note.trim()}>
              Rehacer fase
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
