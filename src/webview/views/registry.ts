import type { ComponentType } from 'react';
import type { PhaseDetail, RunDetail } from '../../shared/protocol';
import type { RunRef } from '../router';
import { CaptureView } from './CaptureView';
import { DesignView } from './DesignView';
import { DigestView } from './DigestView';
import { GenericArtifact } from './GenericArtifact';
import { RequirementsView } from './RequirementsView';
import { TaskQueueView } from './TaskQueueView';
import { TasksView } from './TasksView';

export interface ArtifactViewProps {
  json: unknown;
  run: RunDetail;
  /** Address of the run, for RPC calls. */
  runRef: RunRef;
  phase: PhaseDetail;
  /** True when this phase is the run's current one and its gate waits for a human. */
  awaitingGate: boolean;
}

export interface ArtifactView {
  label: string;
  component: ComponentType<ArtifactViewProps>;
}

/** View ids referenced by workflow YAML (`views: [...]`). Unknown ids fall back to `generic`. */
const VIEWS: Record<string, ArtifactView> = {
  generic: { label: 'Artefacto', component: GenericArtifact },
  // One screen covers both ids the feature workflow declares for Captura.
  interview: { label: 'Entrevista', component: CaptureView },
  'capture-summary': { label: 'Entrevista', component: CaptureView },
  'requirements-cards': { label: 'Requisitos', component: RequirementsView },
  'capture-coverage': { label: 'Requisitos', component: RequirementsView },
  'context-conflicts': { label: 'Requisitos', component: RequirementsView },
  diagrams: { label: 'Diseño', component: DesignView },
  'design-impact': { label: 'Diseño', component: DesignView },
  'design-risks': { label: 'Diseño', component: DesignView },
  'spec-overview': { label: 'Spec', component: TasksView },
  'tasks-board': { label: 'Spec', component: TasksView },
  'task-queue': { label: 'Cola de tareas', component: TaskQueueView },
  digest: { label: 'Digest', component: DigestView },
};

/** Resolves a phase's view list to registered views, deduplicated, never empty. */
export function resolveViews(ids: string[]): { id: string; view: ArtifactView }[] {
  const out: { id: string; view: ArtifactView }[] = [];
  for (const id of ids) {
    const key = VIEWS[id] ? id : 'generic';
    const component = VIEWS[key]!.component;
    if (out.some((v) => v.view.component === component)) continue;
    out.push({ id: key, view: VIEWS[key]! });
  }
  // The raw artifact stays one click away behind every specialised view.
  if (!out.some((v) => v.id === 'generic')) out.push({ id: 'generic', view: VIEWS.generic! });
  return out;
}
