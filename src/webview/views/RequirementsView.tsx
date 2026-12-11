import { useState } from 'react';
import { captureCoverage, type CaptureArtifact, type Requirement, type RequirementsArtifact } from '../../core/spec/coverage';
import { call } from '../rpc';
import type { ArtifactViewProps } from './registry';
import { useRunArtifact } from './useRunArtifact';

type Filter = 'all' | 'pending' | 'questions';

const PRIORITY_LABEL: Record<Requirement['priority'], string> = { must: 'Must', should: 'Should', could: 'Could' };

/** Requirement cards (EARS), answers to agent questions, capture coverage and context conflicts. */
export function RequirementsView({ json, run, awaitingGate }: ArtifactViewProps) {
  const reqs = json as RequirementsArtifact;
  const capture = useRunArtifact<CaptureArtifact>(run.summary.runId, 'capture');
  const [filter, setFilter] = useState<Filter>('all');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [sent, setSent] = useState(false);

  const questions = reqs.items.filter((r) => r.status === 'needs_input');
  const pending = reqs.items.filter((r) => r.status !== 'approved');
  const shown = filter === 'questions' ? questions : filter === 'pending' ? pending : reqs.items;
  const answered = questions.filter((r) => answers[r.id]?.trim());

  const send = () => {
    const note = ['Respuestas del usuario a las dudas de los requisitos:', ...answered.map((r) => `- ${r.id} (${r.question ?? r.title})\n  R: ${answers[r.id]!.trim()}`)].join('\n');
    setSent(true);
    void call('resolveGate', { runId: run.summary.runId, decision: 'request_changes', note });
  };

  return (
    <div className="split">
      <section className="split-main">
        <div className="chips-row" role="tablist" aria-label="Filtrar requisitos">
          <FilterChip active={filter === 'all'} onClick={() => setFilter('all')} label={`Todos ${reqs.items.length}`} />
          <FilterChip active={filter === 'pending'} onClick={() => setFilter('pending')} label={`Pendientes ${pending.length}`} />
          <FilterChip active={filter === 'questions'} onClick={() => setFilter('questions')} label={`Con dudas ${questions.length}`} />
        </div>

        {shown.map((r) => (
          <article key={r.id} className={`card req ${r.status === 'needs_input' ? 'req-question' : ''}`}>
            <span className={`req-icon tone-${r.status === 'approved' ? 'ok' : r.status === 'needs_input' ? 'warn' : 'muted'}`} aria-hidden="true">
              {r.status === 'approved' ? '✓' : r.status === 'needs_input' ? '?' : '○'}
            </span>
            <div className="grow">
              <div className="row">
                <h3>
                  {r.id} · {r.title}
                </h3>
                <span className={`chip prio-${r.priority}`}>{PRIORITY_LABEL[r.priority]}</span>
                {r.status === 'needs_input' && <span className="chip tone-warn">⚠ con duda</span>}
              </div>
              <p className="muted">{r.story}</p>
              <ul className="ears">
                {r.criteria.map((c, i) => (
                  <li key={i}>
                    <span className="ears-kw">CUANDO</span> {c.when} <span className="ears-kw">EL SISTEMA</span> {c.then}
                  </li>
                ))}
              </ul>
              {r.status === 'needs_input' && (
                <div className="req-answer">
                  <label htmlFor={`a-${r.id}`} className="small">
                    <strong>El agente pregunta:</strong> {r.question ?? '¿Puedes concretar este requisito?'}
                  </label>
                  <textarea
                    id={`a-${r.id}`}
                    rows={2}
                    disabled={!awaitingGate || sent}
                    value={answers[r.id] ?? ''}
                    onChange={(e) => setAnswers({ ...answers, [r.id]: e.target.value })}
                  />
                </div>
              )}
            </div>
          </article>
        ))}

        {questions.length > 0 && awaitingGate && (
          <div className="row">
            <span className="muted small grow">
              {sent ? '● El agente está rehaciendo los requisitos con tus respuestas…' : `${answered.length} de ${questions.length} dudas respondidas`}
            </span>
            <button type="button" className="primary small-btn" disabled={sent || answered.length === 0} onClick={send}>
              Responder dudas
            </button>
          </div>
        )}
      </section>

      <aside className="split-side">
        <section className="card">
          <h2>Cobertura de la captura</h2>
          <p className="muted xsmall">Cada punto de la captura y su requisito</p>
          {capture === undefined ? (
            <p className="muted small">Cargando…</p>
          ) : capture === null ? (
            <p className="muted small">Sin captura en este run.</p>
          ) : (
            <ul className="coverage">
              {captureCoverage(capture, reqs.items).map((row) => (
                <li key={row.ref}>
                  <span className="grow small">
                    <span className="muted">{row.label}:</span> {row.text}
                  </span>
                  {row.requirements.length ? (
                    <span className="small tone-ok">{row.requirements.join(' ')}</span>
                  ) : (
                    <span className="small tone-warn">⚠ sin requisito</span>
                  )}
                </li>
              ))}
              {capture.gaps.map((g, i) => (
                <li key={`gap-${i}`}>
                  <span className="grow small">
                    <span className="muted">Hueco:</span> {g}
                  </span>
                  <span className="small tone-warn">⚠ abierto</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <h2>Prioridad</h2>
          {(['must', 'should', 'could'] as const).map((p) => (
            <div key={p} className="row small">
              <span className={`chip prio-${p}`}>{PRIORITY_LABEL[p]}</span>
              <span className="grow" />
              <span className="strong">{reqs.items.filter((r) => r.priority === p).length}</span>
            </div>
          ))}
        </section>

        <section className="card">
          <h2>Conflictos con el contexto</h2>
          {reqs.conflicts.length === 0 ? (
            <p className="tone-ok small">✓ Ninguno</p>
          ) : (
            <ul className="gaps">
              {reqs.conflicts.map((c, i) => (
                <li key={i} className="small tone-warn">
                  ⚠ <strong>{c.contextFile}</strong> · {c.requirement}: {c.description}
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}

function FilterChip({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" role="tab" aria-selected={active} className="tab" onClick={onClick}>
      {label}
    </button>
  );
}
