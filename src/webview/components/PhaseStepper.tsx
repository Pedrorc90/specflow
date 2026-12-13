import { Fragment } from 'react';
import type { PhaseDetail } from '../../shared/protocol';
import { navigate, runPath, type RunRef } from '../router';

/** Generated from the run's workflow phases: done ✓, current numbered with accent, pending grey. */
export function PhaseStepper({ runRef, phases, current, selected }: { runRef: RunRef; phases: PhaseDetail[]; current: string; selected: string }) {
  return (
    <ol className="stepper" aria-label="Fases">
      {phases.map((p, i) => {
        const state = p.status === 'passed' ? 'done' : p.id === current ? 'current' : p.status === 'failed' ? 'failed' : 'pending';
        const icon = state === 'done' ? '✓' : state === 'failed' ? '!' : String(i + 1);
        return (
          <Fragment key={p.id}>
            {i > 0 && <li className="step-sep" aria-hidden="true" />}
            <li>
              <button
                type="button"
                className={`step step-${state} ${p.id === selected ? 'selected' : ''}`}
                aria-current={p.id === current ? 'step' : undefined}
                onClick={() => navigate(runPath(runRef, p.id))}
              >
                <span className="step-icon">{icon}</span>
                {p.name}
              </button>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}
