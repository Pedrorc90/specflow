import type { PhaseBlock } from '../../shared/protocol';

export const KIND_LABELS: Record<string, string> = {
  interview: 'Entrevista',
  generate: 'Generar documento',
  plan: 'Planificar tareas',
  implement: 'Implementar',
  command: 'Ejecutar comando',
  review: 'Revisión por otro agente',
  digest: 'Digest',
};

/** Blocks grouped by kind; clicking one adds a copy after the selected phase. */
export function BlockPalette({ blocks, after, disabled, onAdd }: { blocks: PhaseBlock[]; after?: string; disabled: boolean; onAdd: (key: string) => void }) {
  const kinds = [...new Set(blocks.map((b) => b.kind))];
  return (
    <aside className="card wf-palette" aria-label="Bloques">
      <h2 className="xsmall muted wf-panel-title">Bloques</h2>
      <p className="muted xsmall">{after ? `Se añade detrás de «${after}».` : 'Se añade al final.'}</p>
      {kinds.map((kind) => (
        <div key={kind} className="wf-palette-group">
          <div className="small strong">{KIND_LABELS[kind] ?? kind}</div>
          {blocks
            .filter((b) => b.kind === kind)
            .map((b) => (
              <button key={b.key} type="button" className="wf-block" disabled={disabled} onClick={() => onAdd(b.key)} title={`Añadir una copia de «${b.name}» (${b.workflowName})`}>
                + {b.name} <span className="muted xsmall">{b.workflowName}</span>
              </button>
            ))}
        </div>
      ))}
    </aside>
  );
}
