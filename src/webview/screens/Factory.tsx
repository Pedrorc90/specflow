import type { CatalogWorkflow } from '../components/WorkflowCatalog';
import { factoryKpis, formatDuration, realRuns } from '../kpis';
import { useEffect, useState } from 'react';
import type { FactoryConfig, RunSummary, WorkflowSummary } from '../../shared/protocol';
import { GateInbox } from '../components/GateInbox';
import { RepoNav } from '../components/RepoNav';
import { RunsTable } from '../components/RunsTable';
import { formatEur, StatTile } from '../components/ui';
import { WorkflowCatalog } from '../components/WorkflowCatalog';
import { call, onHostMessage } from '../rpc';
import { contextPath, navigate, newRunPath } from '../router';
import { useRepos } from '../useRepos';

const WEEK_MS = 7 * 86_400_000;
const ACTIVE = new Set<RunSummary['status']>(['running', 'queued', 'awaiting_gate', 'paused']);

/** Workflows of the given repos; those in several of them (the bundled ones) appear once. */
async function loadWorkflows(repoIds: string[]): Promise<CatalogWorkflow[]> {
  const lists = await Promise.all(repoIds.map((repoId) => call('listWorkflows', { repoId }).then((ws) => ws.map((w) => ({ ...w, repoId })), () => [])));
  return [...new Map(lists.flat().map((w) => [w.id, w])).values()];
}

/** `repoIds`: comma-joined, so it is stable between renders. */
function useFactoryData(repoIds: string) {
  const [workflows, setWorkflows] = useState<CatalogWorkflow[]>([]);
  const [config, setConfig] = useState<Partial<FactoryConfig>>({});
  useEffect(() => {
    const load = () => {
      void loadWorkflows(repoIds.split(',').filter(Boolean)).then(setWorkflows);
      call('getConfig').then(setConfig, () => undefined);
    };
    load();
    return onHostMessage((m) => {
      if (m.kind === 'event') load();
    });
  }, [repoIds]);
  return { workflows, config };
}

function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 6 || h >= 21 ? 'Buenas noches' : h < 14 ? 'Buenos días' : 'Buenas tardes';
}

/** Runs, gates and workflows of every repo, or of `repoId`. `allRuns` are always those of all of them. */
export function Factory({ runs: allRuns, repoId }: { runs: RunSummary[]; repoId?: string }) {
  const repos = useRepos();
  const shownRepos = (repos ?? []).filter((r) => r.available && (!repoId || r.id === repoId));
  const { workflows, config } = useFactoryData(shownRepos.map((r) => r.id).join());
  const runs = repoId ? allRuns.filter((r) => r.repo.id === repoId) : allRuns;
  const contextRepo = repoId ?? (repos?.length === 1 ? repos[0]!.id : undefined);
  const active = runs.filter((r) => ACTIVE.has(r.status));
  const waiting = runs.filter((r) => r.pendingGate);
  const working = runs.filter((r) => r.status === 'running');
  const kpis = factoryKpis(runs);
  // The budget is the machine's, not the repo's.
  const weekCost = realRuns(allRuns).filter((r) => Date.now() - Date.parse(r.updatedAt) < WEEK_MS).reduce((sum, r) => sum + r.costEur, 0);
  const budget = config.weeklyBudgetEur;
  const budgetPct = budget ? Math.min(100, Math.round((weekCost / budget) * 100)) : 0;

  return (
    <div className="factory">
      <nav className="sidebar" aria-label="Telar">
        <div className="brand">
          <span className="brand-logo" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M4 6h16M4 12h10M4 18h6" />
            </svg>
          </span>
          <span className="brand-text">
            <span className="strong">Telar</span>
            <span className="muted xsmall">Factory</span>
          </span>
        </div>
        <button type="button" className="nav-item active" aria-current="page">
          Inicio
        </button>
        <button type="button" className="nav-item" onClick={() => document.getElementById('runs')?.scrollIntoView({ behavior: 'smooth' })}>
          Runs <span className="muted">{runs.length}</span>
        </button>
        <button type="button" className="nav-item" disabled={!contextRepo} title={contextRepo ? undefined : 'Elige un repo'} onClick={() => contextRepo && navigate(contextPath(contextRepo))}>
          Contexto
        </button>
        {repos && <RepoNav repos={repos} runs={allRuns} selected={repoId} />}
        <span className="grow" />
        {budget ? (
          <div className="card budget">
            <div className="row small">
              <span className="grow">Presupuesto semanal</span>
              <span className={budgetPct >= 90 ? 'tone-warn' : 'strong'}>{budgetPct}%</span>
            </div>
            <div className="meter" role="progressbar" aria-valuenow={budgetPct} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${budgetPct}%` }} className={budgetPct >= 90 ? 'bg-warn' : 'bg-accent'} />
            </div>
            <div className="muted xsmall">
              {formatEur(weekCost)} de {formatEur(budget)}
            </div>
          </div>
        ) : (
          <div className="card budget">
            <div className="small">Coste últimos 7 días</div>
            <div className="strong">{formatEur(weekCost)}</div>
            <div className="muted xsmall">todos los repos · sin presupuesto semanal</div>
          </div>
        )}
      </nav>

      <main className="factory-main">
        <header className="row">
          <div className="grow">
            <h1>{greeting()}</h1>
            <span className="muted">
              {active.length} {active.length === 1 ? 'run en marcha' : 'runs en marcha'} · {waiting.length} {waiting.length === 1 ? 'espera' : 'esperan'} tu decisión
            </span>
          </div>
          <button type="button" className="primary" disabled={!shownRepos.length} onClick={() => navigate(newRunPath({ repoId }))}>
            + Nuevo run
          </button>
        </header>

        <div className="stats">
          <StatTile label="Runs activos" value={active.length} hint={`${working.length} trabajando`} />
          <StatTile
            label="Aceptadas a la primera"
            value={kpis.firstTryPct === undefined ? '—' : `${kpis.firstTryPct} %`}
            tone={kpis.firstTryPct === undefined ? undefined : kpis.firstTryPct >= 80 ? 'ok' : 'warn'}
            hint={kpis.tasksDone ? `${kpis.tasksFirstTry} de ${kpis.tasksDone} tareas` : 'ninguna tarea aceptada'}
          />
          <StatTile
            label="Tiempo medio feature"
            value={kpis.featureAvgMs === undefined ? '—' : formatDuration(kpis.featureAvgMs)}
            hint={kpis.featureRuns ? `captura → digest · ${kpis.featureRuns} ${kpis.featureRuns === 1 ? 'run' : 'runs'}` : 'ningún feature terminado'}
          />
          <StatTile label="Desvíos del diseño" value={kpis.openDeviations} tone={kpis.openDeviations ? 'warn' : undefined} hint="sin anotar en el diseño" />
        </div>

        {repos?.length === 0 && (
          <section className="card">
            <h2>Empieza por un repo</h2>
            <p className="muted">Registra la carpeta de un proyecto con «+ Añadir repo», a la izquierda.</p>
          </section>
        )}
        <GateInbox runs={runs} />
        <RunsTable runs={runs} />
      </main>

      <WorkflowCatalog workflows={workflows} runs={runs} />
    </div>
  );
}
