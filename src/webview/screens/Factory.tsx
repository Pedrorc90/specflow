import { useEffect, useState } from 'react';
import type { FactoryConfig, RunSummary, WorkflowSummary } from '../../shared/protocol';
import { GateInbox } from '../components/GateInbox';
import { RunsTable } from '../components/RunsTable';
import { formatEur, StatTile } from '../components/ui';
import { WorkflowCatalog } from '../components/WorkflowCatalog';
import { call, onHostMessage } from '../rpc';
import { navigate } from '../router';

const WEEK_MS = 7 * 86_400_000;
const ACTIVE = new Set<RunSummary['status']>(['running', 'queued', 'awaiting_gate', 'paused']);

function useFactoryData() {
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [config, setConfig] = useState<FactoryConfig>({});
  useEffect(() => {
    const load = () => {
      void call('listWorkflows').then(setWorkflows);
      void call('getConfig').then(setConfig);
    };
    load();
    return onHostMessage((m) => {
      if (m.kind === 'event') load();
    });
  }, []);
  return { workflows, config };
}

function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 6 || h >= 21 ? 'Buenas noches' : h < 14 ? 'Buenos días' : 'Buenas tardes';
}

export function Factory({ runs }: { runs: RunSummary[] }) {
  const { workflows, config } = useFactoryData();
  const active = runs.filter((r) => ACTIVE.has(r.status));
  const waiting = runs.filter((r) => r.pendingGate);
  const working = runs.filter((r) => r.status === 'running');
  const done = runs.filter((r) => r.status === 'done');
  const failed = runs.filter((r) => r.status === 'failed');
  const weekCost = runs.filter((r) => Date.now() - Date.parse(r.updatedAt) < WEEK_MS).reduce((sum, r) => sum + r.costEur, 0);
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
        <button type="button" className="nav-item" onClick={() => navigate('/context')}>
          Contexto
        </button>
        <span className="grow" />
        {budget !== undefined && (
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
          <button type="button" className="primary" onClick={() => void call('newRun', {})}>
            + Nuevo run
          </button>
        </header>

        <div className="stats">
          <StatTile label="Runs activos" value={active.length} hint={`${working.length} trabajando`} />
          <StatTile label="Esperan tu decisión" value={waiting.length} tone={waiting.length ? 'warn' : undefined} hint="gates pendientes" />
          <StatTile label="Coste últimos 7 días" value={formatEur(weekCost)} hint={budget ? `de ${formatEur(budget)}` : 'sin presupuesto semanal'} />
          <StatTile label="Runs cerrados" value={done.length} tone={done.length ? 'ok' : undefined} hint={failed.length ? `${failed.length} fallidos` : 'ninguno fallido'} />
        </div>

        <GateInbox runs={runs} />
        <RunsTable runs={runs} />
      </main>

      <WorkflowCatalog workflows={workflows} />
    </div>
  );
}
