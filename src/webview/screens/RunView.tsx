import { useCallback, useEffect, useState } from 'react';
import type { ArtifactPayload, PhaseDetail, RunDetail } from '../../shared/protocol';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { GateBar } from '../components/GateBar';
import { PhaseStepper } from '../components/PhaseStepper';
import { ReviewPanel } from '../components/ReviewPanel';
import { runStatus } from '../components/ui';
import { Link } from '../link';
import { factoryPath, type RunRef } from '../router';
import { call, onHostMessage } from '../rpc';
import { resolveViews } from '../views/registry';

function useRunDetail({ repoId, runId }: RunRef) {
  const [run, setRun] = useState<RunDetail>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => call('getRun', { repoId, runId }).then((r) => (setRun(r), setError(undefined)), (e: Error) => setError(e.message)), [repoId, runId]);
  useEffect(() => {
    void load();
    return onHostMessage((m) => {
      if (m.kind === 'event') void load();
    });
  }, [load]);
  return { run, error };
}

function useArtifact({ repoId, runId }: RunRef, phase: PhaseDetail | undefined) {
  const [artifact, setArtifact] = useState<ArtifactPayload | null>();
  // Reload when the phase is re-executed (attempts) or changes status.
  const key = phase ? `${phase.id}:${phase.attempts}:${phase.status}` : '';
  useEffect(() => {
    if (!phase) return;
    setArtifact(undefined);
    void call('getArtifact', { repoId, runId, artifact: phase.artifact }).then(setArtifact, () => setArtifact(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoId, runId, key]);
  return artifact;
}

export function RunView({ repoId, runId, phaseId }: RunRef & { phaseId?: string }) {
  const runRef = { repoId, runId };
  const { run, error } = useRunDetail(runRef);
  const [markdown, setMarkdown] = useState(false);
  const selected = run?.phases.find((p) => p.id === (phaseId ?? run.summary.currentPhase.id));
  const artifact = useArtifact(runRef, selected);
  const views = resolveViews(selected?.views ?? []);
  const [viewId, setViewId] = useState<string>();
  const activeView = views.find((v) => v.id === viewId) ?? views[0]!;

  if (error && !run) return <div className="page" role="alert">⚠ {error}</div>;
  if (!run || !selected) return <div className="page muted">Cargando…</div>;

  const { summary } = run;
  const status = runStatus(summary);

  return (
    <div className="run">
      <header className="run-header">
        <Link to={factoryPath(repoId)}>← Factory</Link>
        <span className="pill" title="Repo">
          {summary.repo.name}
        </span>
        <span className="run-workflow muted small">
          Workflow <span className="pill">{summary.workflow.name}</span>
        </span>
        {run.worktree && (
          <span
            className={`pill mono xsmall ${run.worktree.dirtyBase ? 'tone-warn' : ''}`}
            title={`Worktree ${run.worktree.path} · desde ${run.worktree.base.slice(0, 7)}${
              run.worktree.dirtyBase ? '\n⚠ Tenías cambios sin commitear al crearla: no están en esta rama.' : ''
            }`}
          >
            ⎇ {run.worktree.branch}
            {run.worktree.dirtyBase && ' ⚠'}
          </span>
        )}
        <PhaseStepper runRef={runRef} phases={run.phases} current={summary.currentPhase.id} selected={selected.id} />
        <span className="grow" />
        <GateBar
          key={`${summary.currentPhase.id}:${summary.status}:${run.phases.find((p) => p.id === summary.currentPhase.id)?.attempts}:${summary.pendingGate?.subject ?? ''}`}
          run={run}
          runRef={runRef}
          markdown={markdown}
          onToggleMarkdown={artifact?.markdown ? () => setMarkdown(!markdown) : undefined}
        />
      </header>

      <main className="run-main">
        {run.hookFailures.map((f) => (
          <details key={f.at + f.hook} className="notice notice-warn hook-failure" role="status">
            <summary>
              ⚠ Falló el hook <span className="mono">{f.hook}</span>: <span className="mono">{f.command}</span> (código {f.exitCode})
            </summary>
            {f.output && <pre className="mono xsmall">{f.output}</pre>}
          </details>
        ))}
        <div className="row">
          <div className="grow">
            <h1>
              {selected.name} <span className="muted small">· {summary.title}</span>
              {summary.test && <span className="chip chip-outline xsmall test-chip" title="Run de prueba de un borrador: agentes de prueba, sin coste real">prueba</span>}
            </h1>
            <span className={`small tone-${status.tone}`}>{status.text}</span>
            {selected.attempts > 1 && <span className="muted small"> · intento {selected.attempts}</span>}
            {artifact && artifact.versions.length > 0 && <span className="muted small"> · v{artifact.versions.length + 1}</span>}
          </div>
          {views.length > 1 && !markdown && (
            <div className="tabs" role="tablist">
              {views.map((v) => (
                <button key={v.id} type="button" role="tab" aria-selected={v.id === activeView.id} className="tab" onClick={() => setViewId(v.id)}>
                  {v.view.label}
                </button>
              ))}
            </div>
          )}
          {artifact?.markdown && (
            <button type="button" className="link small" onClick={() => void call('openArtifact', { ...runRef, artifact: selected.artifact })}>
              Abrir .md en editor
            </button>
          )}
        </div>

        <PhaseNotice phase={selected} />
        {selected.gateType === 'agent-review' && <ReviewPanel runRef={runRef} run={run} phase={selected} />}

        {artifact === undefined ? (
          <p className="muted">Cargando artefacto…</p>
        ) : artifact === null ? (
          selected.status !== 'running' && <p className="muted">Esta fase todavía no ha producido «{selected.artifact}».</p>
        ) : markdown ? (
          <pre className="markdown card">{artifact.markdown}</pre>
        ) : (
          <ErrorBoundary
            key={`${selected.id}:${activeView.id}:${selected.attempts}`}
            fallback={
              activeView.id !== 'generic' && (
                <button type="button" className="secondary small-btn" onClick={() => setViewId('generic')}>
                  Ver el artefacto en bruto
                </button>
              )
            }
          >
            <activeView.view.component
              json={artifact.json}
              run={run}
              runRef={runRef}
              phase={selected}
              awaitingGate={summary.status === 'awaiting_gate' && selected.id === summary.currentPhase.id}
            />
          </ErrorBoundary>
        )}
      </main>
    </div>
  );
}

function PhaseNotice({ phase }: { phase: PhaseDetail }) {
  if (phase.status === 'running') return <p className="notice tone-accent">● El agente está trabajando en esta fase…</p>;
  if (phase.lastError)
    return (
      <div className="notice notice-err" role="alert">
        <strong>✕ La fase falló</strong>
        <pre>{phase.lastError}</pre>
      </div>
    );
  if (phase.reentry)
    return (
      <div className="notice notice-warn" role="status">
        <strong>
          ↩ Volvió aquí: «{phase.reentry.from}» falló {phase.reentry.failures} {phase.reentry.failures === 1 ? 'vez' : 'veces'}. El agente rehízo esta fase con ese error como feedback.
        </strong>
        {phase.reentry.reason && <pre>{phase.reentry.reason}</pre>}
      </div>
    );
  if (phase.gate?.result === 'fail' && phase.gate.note)
    return (
      <div className="notice notice-warn">
        <strong>{phase.gate.by === 'human' ? '✎ Pediste cambios' : `⚠ Gate fallida (${phase.gate.by})`}</strong>
        <pre>{phase.gate.note}</pre>
      </div>
    );
  if (phase.gate?.by === 'auto_if') return <p className="notice tone-ok small">✓ Aprobada automáticamente ({phase.gate.note})</p>;
  return null;
}
