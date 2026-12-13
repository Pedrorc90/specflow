import { useState } from 'react';
import type { PhaseDetail, RunDetail } from '../../shared/protocol';
import type { RunRef } from '../router';
import { call } from '../rpc';

/** Actions for the run's pending gate. Always acts on the current phase, whichever phase is being viewed. */
export function GateBar({ run, runRef, onToggleMarkdown, markdown }: { run: RunDetail; runRef: RunRef; onToggleMarkdown?: () => void; markdown: boolean }) {
  const [mode, setMode] = useState<'idle' | 'changes' | 'discard' | 'sent'>('idle');
  const [note, setNote] = useState('');
  const { summary, phases } = run;
  const index = phases.findIndex((p) => p.id === summary.currentPhase.id);
  const next: PhaseDetail | undefined = phases[index + 1];
  const passed = phases.filter((p) => p.status === 'passed').length;
  const subject = summary.pendingGate?.subject ?? '';
  const taskId = subject.startsWith('task:') ? subject.slice('task:'.length) : undefined;

  const send = (decision: 'approve' | 'request_changes' | 'discard') => {
    setMode('sent');
    call('resolveGate', { ...runRef, decision, note: decision === 'request_changes' ? note : undefined }).then(
      () => setNote(''),
      () => setMode('idle'), // e.g. already resolved from another client; the note is kept
    );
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
          {taskId &&
            (mode === 'discard' ? (
              <button type="button" className="danger small-btn" title="Deshace sus cambios en la rama del run y descarta las tareas que dependen de ella" onClick={() => send('discard')}>
                ¿Seguro? Descartar
              </button>
            ) : (
              <button type="button" className="secondary small-btn" onClick={() => setMode('discard')}>
                Descartar tarea
              </button>
            ))}
          <button type="button" className="primary small-btn" onClick={() => send('approve')}>
            {taskId ? `Aceptar tarea ${taskId}` : next ? `Aprobar → ${next.name}` : 'Aprobar y cerrar'}
          </button>
        </>
      )}
      {summary.status === 'paused' && (
        <button type="button" className="primary small-btn" onClick={() => void call('resumeRun', runRef)}>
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
            {taskId ? `¿Qué debe cambiar en la tarea ${taskId}?` : `¿Qué debe cambiar en «${summary.currentPhase.name}»?`}
          </label>
          <textarea id="changes-note" autoFocus rows={5} value={note} onChange={(e) => setNote(e.target.value)} placeholder={taskId ? 'El agente rehará la tarea en su misma sesión, con esta nota.' : 'El agente rehará la fase con esta nota como feedback.'} />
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
