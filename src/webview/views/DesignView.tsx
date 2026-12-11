import { useMemo, useState } from 'react';
import type { RequirementsArtifact, Task } from '../../core/spec/coverage';
import { componentStatus, suggestDiagrams, toMermaid, type DesignArtifact } from '../../core/spec/diagrams';
import { MermaidDiagram } from '../components/MermaidDiagram';
import { call } from '../rpc';
import type { ArtifactViewProps } from './registry';
import { useRunArtifact } from './useRunArtifact';

/** Diagrams derived from design.json (suggested by content, never drawn by the LLM) plus decisions, impact and risks. */
export function DesignView({ json, run }: ArtifactViewProps) {
  const design = json as DesignArtifact;
  const runId = run.summary.runId;
  const requirements = useRunArtifact<RequirementsArtifact>(runId, 'requirements');
  const tasks = useRunArtifact<{ items: Task[] }>(runId, 'tasks');
  const implementation = useRunArtifact<{ tasks: { id: number; status: string }[] }>(runId, 'implementation');

  const suggestions = useMemo(() => suggestDiagrams(design), [design]);
  const [diagramId, setDiagramId] = useState<string>();
  const current = suggestions.find((s) => s.id === diagramId) ?? suggestions[0];
  const [componentId, setComponentId] = useState<string>();
  const component = design.components.find((c) => c.id === componentId);

  const status = useMemo(() => componentStatus(design, tasks?.items, implementation?.tasks), [design, tasks, implementation]);
  const diagram = useMemo(() => (current ? safe(() => toMermaid(design, current.id, status)) : undefined), [design, current, status]);

  const cited = new Set([...design.components.flatMap((c) => c.requirements), ...design.flows.flatMap((f) => f.steps.flatMap((s) => s.requirements ?? []))]);
  const reqIds = requirements ? requirements.items.map((r) => r.id) : [...cited].sort();
  const missing = reqIds.filter((id) => !cited.has(id));

  return (
    <div className="design">
      <aside className="design-left">
        <section className="card">
          <h2>Diagramas propuestos</h2>
          <p className="muted xsmall">Elegidos según lo que contiene el diseño</p>
          {suggestions.length === 0 ? (
            <p className="muted small">El diseño no tiene componentes, flujos, entidades ni estados que dibujar.</p>
          ) : (
            <div className="diagram-list" role="tablist" aria-label="Diagramas">
              {suggestions.map((s) => (
                <button key={s.id} type="button" role="tab" aria-selected={s.id === current?.id} className="diagram-pick" onClick={() => setDiagramId(s.id)}>
                  <span className="strong">{s.title}</span>
                  <span className="muted xsmall">{s.reason}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        {design.decisions.length > 0 && (
          <section className="card">
            <h2>Decisiones</h2>
            <ul className="decisions">
              {design.decisions.map((d, i) => (
                <li key={i}>
                  <div className="small strong">{d.title}</div>
                  <div className="muted xsmall">{d.rationale}</div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>

      <section className="design-main">
        {design.summary && <p className="muted">{design.summary}</p>}
        {current && (
          <div className="card">
            <div className="row">
              <h2 className="grow">{current.title}</h2>
              {current.kind === 'components' && <span className="muted xsmall">Clic en un componente para ver sus ficheros</span>}
            </div>
            {diagram instanceof Error ? (
              <div className="notice notice-err" role="alert">✕ {diagram.message}</div>
            ) : (
              diagram && <MermaidDiagram code={diagram.code} nodes={diagram.nodes} onNodeClick={setComponentId} />
            )}
            {current.kind === 'components' && (
              <div className="legend xsmall muted">
                <span className="lg lg-done">hecho</span>
                <span className="lg lg-running">en curso</span>
                <span className="lg lg-pending">pendiente</span>
                <span className="lg lg-new">nuevo</span>
              </div>
            )}
          </div>
        )}

        {component && (
          <div className="card">
            <div className="row">
              <h3 className="grow">
                {component.name} <span className="muted small">· {component.kind}</span>
              </h3>
              {component.isNew && <span className="chip chip-outline">nuevo</span>}
              {component.requirements.map((r) => (
                <span key={r} className="chip">
                  {r}
                </span>
              ))}
              <button type="button" className="link small" onClick={() => setComponentId(undefined)} aria-label="Cerrar detalle">
                ✕
              </button>
            </div>
            {component.files.length === 0 ? (
              <p className="muted small">Sin ficheros asociados.</p>
            ) : (
              <ul className="files">
                {component.files.map((f) => (
                  <li key={f}>
                    <button type="button" className="link small mono" onClick={() => void call('openFile', { path: f })}>
                      {f}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <aside className="design-right">
        <section className="card">
          <h2>Impacto en el código</h2>
          <div className="row small">
            <span className="grow">Ficheros nuevos</span>
            <span className="strong">{design.impact.newFiles}</span>
          </div>
          <div className="row small">
            <span className="grow">Ficheros modificados</span>
            <span className="strong">{design.impact.modifiedFiles}</span>
          </div>
          <div className="row small">
            <span className="grow">Dependencias nuevas</span>
            <span className={`strong ${design.impact.newDependencies.length ? 'tone-warn' : ''}`}>{design.impact.newDependencies.length}</span>
          </div>
          {design.impact.newDependencies.length > 0 && (
            <div className="chips">
              {design.impact.newDependencies.map((d) => (
                <span key={d} className="chip chip-outline mono">
                  {d}
                </span>
              ))}
            </div>
          )}
        </section>

        <section className="card">
          <h2>Requisitos cubiertos</h2>
          <div className="chips">
            {reqIds.map((id) => (
              <span key={id} className={`chip ${cited.has(id) ? '' : 'chip-warn'}`}>
                {id}
              </span>
            ))}
          </div>
          {missing.length > 0 && <p className="tone-warn xsmall">⚠ {missing.join(', ')} no aparece en ningún componente ni flujo</p>}
        </section>

        <section className="card">
          <h2>Riesgos</h2>
          {design.risks.length === 0 ? (
            <p className="tone-ok small">✓ Ninguno señalado</p>
          ) : (
            <ul className="gaps">
              {design.risks.map((r, i) => (
                <li key={i} className="small tone-warn">
                  ⚠ {r}
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}

function safe<T>(fn: () => T): T | Error {
  try {
    return fn();
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}
