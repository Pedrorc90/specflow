import type { ComponentType } from 'react';
import { GenericArtifact } from './GenericArtifact';

export interface ArtifactViewProps {
  json: unknown;
}

export interface ArtifactView {
  label: string;
  component: ComponentType<ArtifactViewProps>;
}

/** View ids referenced by workflow YAML (`views: [...]`). Unknown ids fall back to `generic`. */
const VIEWS: Record<string, ArtifactView> = {
  generic: { label: 'Artefacto', component: GenericArtifact },
};

/** Resolves a phase's view list to registered views, deduplicated, never empty. */
export function resolveViews(ids: string[]): { id: string; view: ArtifactView }[] {
  const seen = new Set<string>();
  const out: { id: string; view: ArtifactView }[] = [];
  for (const id of ids) {
    const key = VIEWS[id] ? id : 'generic';
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: key, view: VIEWS[key]! });
  }
  return out.length ? out : [{ id: 'generic', view: VIEWS.generic! }];
}
