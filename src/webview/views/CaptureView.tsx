import { useState, type ReactNode } from 'react';
import { call } from '../rpc';
import type { ArtifactViewProps } from './registry';

interface Capture {
  goal: string;
  users: string[];
  constraints: string[];
  outOfScope: string[];
  answers: { question: string; answer: string }[];
  gaps: string[];
  clarity: number;
}

/** Same threshold the feature workflow uses in `auto_if` (clarity >= 0.8). */
const READY = 0.8;

/**
 * Interview screen: the request and settled Q&A as a conversation, one answer box per open gap.
 * Answering sends a "request changes" note, so the interviewer redoes the phase in the same session.
 */
export function CaptureView({ json, run, phase, awaitingGate }: ArtifactViewProps) {
  const capture = json as Capture;
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [extra, setExtra] = useState('');
  const [sent, setSent] = useState(false);
  const answered = capture.gaps.map((q, i) => ({ q, a: (answers[i] ?? '').trim() })).filter((x) => x.a);
  const canSend = awaitingGate && !sent && (answered.length > 0 || extra.trim().length > 0);

  const send = () => {
    const lines = ['Respuestas del usuario a los huecos abiertos:', ...answered.map((x) => `- P: ${x.q}\n  R: ${x.a}`)];
    if (extra.trim()) lines.push('', `Comentario adicional: ${extra.trim()}`);
    const unanswered = capture.gaps.length - answered.length;
    if (unanswered > 0) lines.push('', `${unanswered} hueco(s) siguen sin respuesta: mantenlos en gaps.`);
    setSent(true);
    void call('resolveGate', { runId: run.summary.runId, decision: 'request_changes', note: lines.join('\n') });
  };

  return (
    <div className="capture">
      <section className="chat" aria-label="Entrevista">
        {run.input?.description && <Bubble who="user">{run.input.description}</Bubble>}
        {capture.answers.map((qa, i) => (
          <div key={i} className="qa">
            <Bubble who="agent">{qa.question}</Bubble>
            <Bubble who="user">{qa.answer}</Bubble>
          </div>
        ))}

        {phase.status === 'running' || sent ? (
          <Bubble who="agent">
            <span className="tone-accent">● Actualizando la captura con tus respuestas…</span>
          </Bubble>
        ) : capture.gaps.length === 0 ? (
          <Bubble who="agent">No me quedan dudas. Si el resumen es correcto, aprueba para generar los requisitos.</Bubble>
        ) : (
          <Bubble who="agent">
            <p className="gap-intro">
              {capture.gaps.length === 1 ? 'Me falta una respuesta' : `Me faltan ${capture.gaps.length} respuestas`} para cerrar el alcance:
            </p>
            <form
              className="gap-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (canSend) send();
              }}
            >
              {capture.gaps.map((gap, i) => (
                <label key={i} className="gap-field">
                  <span>{gap}</span>
                  <textarea
                    rows={2}
                    disabled={!awaitingGate}
                    value={answers[i] ?? ''}
                    onChange={(e) => setAnswers({ ...answers, [i]: e.target.value })}
                    placeholder="Tu respuesta (déjalo vacío si aún no lo sabes)"
                  />
                </label>
              ))}
              <label className="gap-field">
                <span className="muted">Algo más que deba saber (opcional)</span>
                <textarea rows={2} disabled={!awaitingGate} value={extra} onChange={(e) => setExtra(e.target.value)} />
              </label>
              <div className="row">
                <span className="muted small grow">
                  {awaitingGate ? `${answered.length} de ${capture.gaps.length} respondidas · el agente rehará la captura` : 'Esta fase ya no espera respuestas.'}
                </span>
                <button type="submit" className="primary small-btn" disabled={!canSend}>
                  Responder
                </button>
              </div>
            </form>
          </Bubble>
        )}
      </section>

      <aside className="capture-side">
        <Clarity value={capture.clarity} />
        <section className="card">
          <h2>Lo que ya sabemos</h2>
          <Known label="Objetivo" items={[capture.goal]} />
          <Known label="Usuarios" items={capture.users} />
          <Known label="Restricciones" items={capture.constraints} />
          <Known label="Fuera de alcance" items={capture.outOfScope} />
        </section>
        <section className="card">
          <h2>Huecos detectados</h2>
          {capture.gaps.length === 0 ? (
            <p className="tone-ok small">✓ Ninguno</p>
          ) : (
            <ul className="gaps">
              {capture.gaps.map((g, i) => (
                <li key={i} className="tone-warn small">
                  ⚠ {g}
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}

function Bubble({ who, children }: { who: 'user' | 'agent'; children: ReactNode }) {
  return (
    <div className={`bubble bubble-${who}`}>
      <span className="bubble-who">{who === 'user' ? 'Tú' : 'Agente'}</span>
      <div>{children}</div>
    </div>
  );
}

function Clarity({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const ready = value >= READY;
  return (
    <section className="card">
      <div className="row">
        <h2 className="grow">Claridad del alcance</h2>
        <span className={`strong ${ready ? 'tone-ok' : 'tone-warn'}`}>{pct}%</span>
      </div>
      <div className="meter clarity" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: `${pct}%` }} className={ready ? 'bg-ok' : 'bg-warn'} />
        <span className="meter-mark" style={{ left: `${READY * 100}%` }} aria-hidden="true" />
      </div>
      <p className="muted xsmall">
        {ready ? '✓ Listo para generar requisitos con confianza.' : `Al ${READY * 100}% se pueden generar los requisitos con confianza.`}
      </p>
    </section>
  );
}

function Known({ label, items }: { label: string; items: string[] }) {
  if (!items.length || !items.some(Boolean)) return null;
  return (
    <div className="known">
      <div className="known-label">{label}</div>
      {items.map((t, i) => (
        <div key={i} className="small">
          {t}
        </div>
      ))}
    </div>
  );
}
