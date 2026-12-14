import { useEffect, useState } from 'react';
import type { WorkflowCheck, WorkflowDetail } from '../../shared/protocol';
import { YamlEditor } from '../components/YamlEditor';
import { gateDescription, gateLabel, historyText } from '../workflow-text';
import { Link } from '../link';
import { factoryPath, navigate, newRunPath } from '../router';
import { call, onHostMessage } from '../rpc';

/** Unsaved YAML: `base` is what the file held when editing started, so a save can spot changes made meanwhile. */
interface Draft {
  yaml: string;
  base: string;
}

/** Validates the draft a moment after the user stops typing. */
function useCheck(yaml: string | undefined): WorkflowCheck | undefined {
  const [check, setCheck] = useState<WorkflowCheck & { yaml: string }>();
  useEffect(() => {
    if (yaml === undefined) return setCheck(undefined);
    let current = true;
    const timer = setTimeout(() => {
      call('validateWorkflow', { yaml }).then((c) => current && setCheck({ ...c, yaml }), () => undefined);
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [yaml]);
  // A result for an older draft is no result.
  return check?.yaml === yaml ? check : undefined;
}

/** A workflow of a repo: its flow, its YAML (editable) and, per phase, what it does and how it has gone. */
export function WorkflowView({ repoId, workflowId }: { repoId: string; workflowId: string }) {
  const [detail, setDetail] = useState<WorkflowDetail>();
  const [error, setError] = useState<string>();
  const [tab, setTab] = useState<'visual' | 'yaml'>('visual');
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const check = useCheck(draft?.yaml);

  useEffect(() => {
    const load = () =>
      call('getWorkflow', { repoId, workflowId }).then(
        (d) => (setDetail(d), setError(undefined)),
        (e: Error) => setError(e.message),
      );
    void load();
    return onHostMessage((m) => {
      if (m.kind === 'event' && m.repoId === repoId) void load();
    });
  }, [repoId, workflowId]);

  if (error) {
    return (
      <div className="page">
        <Link to={factoryPath(repoId)}>← Factory</Link>
        <p role="alert">⚠ {error}</p>
      </div>
    );
  }
  if (!detail) return <div className="page muted">Cargando…</div>;

  const dirty = draft !== undefined && draft.yaml !== draft.base;
  const checking = dirty && !check;
  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setSaveError(undefined);
    try {
      await call('saveWorkflow', { repoId, workflowId, yaml: draft.yaml, base: draft.base });
      setDraft(undefined);
      setSaved(true);
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const phase = detail.phases.find((p) => p.id === selected) ?? detail.phases[0]!;
  const nameOf = (id: string) => detail.phases.find((p) => p.id === id)?.name ?? id;
  const loops = detail.phases.filter((p) => p.on_fail?.goto);

  return (
    <div className="page workflow-page">
      <header className="row wf-header">
        <Link to={factoryPath(repoId)}>← Factory</Link>
        <h1 className="grow">
          {detail.summary.name}{' '}
          <span className="muted small">
            v{detail.summary.version} · {detail.origin === 'project' ? 'del proyecto' : 'incluido en Telar'}
          </span>
        </h1>
        <div className="tabs" role="tablist">
          <button type="button" role="tab" className="tab" aria-selected={tab === 'visual'} onClick={() => setTab('visual')}>
            Visual
          </button>
          <button type="button" role="tab" className="tab" aria-selected={tab === 'yaml'} onClick={() => setTab('yaml')}>
            YAML{dirty ? ' •' : ''}
          </button>
        </div>
        <button type="button" className="primary" onClick={() => navigate(newRunPath({ repoId, workflowId }))}>
          + Nuevo run
        </button>
      </header>
      {detail.summary.description && <p className="muted">{detail.summary.description}</p>}

      {tab === 'yaml' ? (
        <section className="wf-yaml-tab">
          <div className="row small">
            <span className="grow muted">
              {detail.origin === 'project'
                ? 'Se guarda en el fichero del repo. Los runs ya creados siguen con su copia.'
                : 'Incluido en Telar: al guardar se crea una copia en .telar/workflows/ que lo sustituye solo en este repo.'}
            </span>
            {saved && !dirty && <span className="tone-ok">✓ Guardado</span>}
            <button type="button" className="secondary" disabled={!dirty || saving} onClick={() => (setDraft(undefined), setSaveError(undefined))}>
              Descartar cambios
            </button>
            <button type="button" className="primary" disabled={!dirty || saving || checking || !check?.ok} onClick={() => void save()}>
              {saving ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
          {saveError && (
            <p role="alert" className="notice notice-err">
              {saveError}
            </p>
          )}
          <YamlEditor
            value={draft?.yaml ?? detail.yaml}
            onChange={(yaml) => {
              setSaved(false);
              setDraft((d) => ({ yaml, base: d?.base ?? detail.yaml }));
            }}
            errors={dirty ? (check?.errors ?? []) : []}
            warnings={dirty ? (check?.warnings ?? []) : []}
          />
        </section>
      ) : (
        <>
        {dirty && <p className="notice notice-warn small">Hay cambios sin guardar en la pestaña YAML; aquí se ve la versión guardada.</p>}
        <div className="wf-layout">
          <section className="wf-canvas">
            <p className="muted small">Cada fase = agente + skills + artefacto de salida + vista + gate</p>
            <ol className="wf-flow">
              {detail.phases.map((p, i) => (
                <li key={p.id}>
                  {i > 0 && (
                    <span className="wf-arrow" aria-hidden="true">
                      →
                    </span>
                  )}
                  <button type="button" className="card wf-phase" aria-pressed={p.id === phase.id} onClick={() => setSelected(p.id)}>
                    <span className="muted xsmall">{i + 1}</span>
                    <span className="strong">{p.name}</span>
                    <span className="muted small mono">→ {p.output.artifact}</span>
                    <span className="muted xsmall">{gateLabel(p.gate)}</span>
                  </button>
                </li>
              ))}
            </ol>
            {loops.map((p) => (
              <p key={p.id} className="muted small">
                ↺ si la gate de «{p.name}» falla {(p.on_fail!.retry ?? 0) + 1} {(p.on_fail!.retry ?? 0) + 1 === 1 ? 'vez' : 'veces'} → volver a «{nameOf(p.on_fail!.goto!)}»
              </p>
            ))}
          </section>

          <aside className="card wf-panel" aria-label={`Fase ${phase.name}`}>
            <h2 className="xsmall muted wf-panel-title">Fase · {phase.name}</h2>
            <PanelField label="Agente">
              <span className="strong">{phase.agent.role}</span> <span className="muted small">{phase.agent.model ?? detail.defaults.model}</span>
            </PanelField>
            <PanelField label="Entradas">
              <Chips items={phase.inputs} empty="ninguna" />
            </PanelField>
            <PanelField label="Skills">
              <Chips items={phase.skills} empty="ninguna" />
            </PanelField>
            <PanelField label="Herramientas">
              <Chips items={phase.tools} empty="ninguna" />
            </PanelField>
            <PanelField label="Vistas del artefacto">
              <Chips items={phase.views} empty="genérica" />
            </PanelField>
            <PanelField label="Salida">
              <span className="mono small">
                {phase.output.artifact} · {phase.output.schema}
              </span>
            </PanelField>
            <PanelField label="Gate">{gateDescription(phase.gate)}</PanelField>
            <PanelField label="Últimas 10 ejecuciones de esta fase">{historyText(detail.history[phase.id])}</PanelField>
          </aside>
        </div>
        </>
      )}
    </div>
  );
}

function PanelField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="wf-field">
      <div className="muted xsmall">{label}</div>
      <div>{children}</div>
    </div>
  );
}

function Chips({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <span className="muted small">{empty}</span>;
  return (
    <span className="chips">
      {items.map((x) => (
        <span key={x} className="chip mono">
          {x}
        </span>
      ))}
    </span>
  );
}
