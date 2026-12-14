import type { PhasePatch, WorkflowPhase } from '../../shared/protocol';

const MODELS = ['claude-opus', 'claude-sonnet', 'claude-haiku'];
const GATES: [WorkflowPhase['gate']['type'], string][] = [
  ['human', 'Aprobación humana'],
  ['command', 'Comando'],
  ['eval', 'Eval de calidad'],
  ['agent-review', 'Revisión por otro agente'],
  ['none', 'Sin gate'],
];

/**
 * The editable fields of a phase. Text is applied when the field loses focus (or on Enter), choices at once;
 * every change goes to the same draft as the YAML tab. Inputs are keyed by their value so an outside change
 * (the YAML tab, another phase) shows up.
 */
export function PhaseForm({ phase, defaultModel, disabled, onPatch }: { phase: WorkflowPhase; defaultModel: string; disabled: boolean; onPatch: (patch: PhasePatch) => void }) {
  const gate = phase.gate;
  const setGate = (g: WorkflowPhase['gate']) => onPatch({ gate: g });
  const model = phase.agent.model ?? '';

  return (
    <fieldset className="phase-form" disabled={disabled}>
      <Field label="Nombre">
        <TextInput value={phase.name} onCommit={(name) => name.trim() && onPatch({ name: name.trim() })} />
      </Field>
      <Field label="Agente">
        <div className="row">
          <span className="strong mono small">{phase.agent.role}</span>
          <select aria-label="Modelo" value={model} onChange={(e) => onPatch({ model: e.target.value })}>
            <option value="">Por defecto ({defaultModel})</option>
            {[...MODELS, ...(model && !MODELS.includes(model) ? [model] : [])].map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
      </Field>
      <ListField label="Entradas" items={phase.inputs} onCommit={(inputs) => onPatch({ inputs })} />
      <ListField label="Skills" items={phase.skills} onCommit={(skills) => onPatch({ skills })} />
      <ListField label="Herramientas" items={phase.tools} onCommit={(tools) => onPatch({ tools })} />
      <ListField label="Vistas del artefacto" items={phase.views} onCommit={(views) => onPatch({ views })} />
      <Field label="Gate">
        <select aria-label="Tipo de gate" value={gate.type} onChange={(e) => setGate(newGate(e.target.value as WorkflowPhase['gate']['type'], gate))}>
          {GATES.map(([type, label]) => (
            <option key={type} value={type}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      {gate.type === 'human' && (
        <Field label="Se salta si (auto_if)">
          <TextInput mono value={gate.auto_if ?? ''} placeholder="confidence >= 0.9" onCommit={(auto_if) => setGate({ ...gate, auto_if: auto_if.trim() || undefined })} />
        </Field>
      )}
      {gate.type === 'command' && (
        <>
          <Field label="Comando">
            <TextInput mono value={gate.command ?? ''} onCommit={(command) => setGate({ ...gate, command: command.trim() })} />
          </Field>
          <label className="row small">
            <input type="checkbox" checked={gate.expect_fail ?? false} onChange={(e) => setGate({ ...gate, expect_fail: e.target.checked || undefined })} />
            Debe fallar (reproducir un bug)
          </label>
        </>
      )}
      {gate.type === 'eval' && (
        <>
          <Field label="Umbral (0 a 1)">
            <TextInput value={String(gate.threshold ?? '')} onCommit={(t) => setGate({ ...gate, threshold: t.trim() === '' ? undefined : Number(t) })} />
          </Field>
          <Field label="Rúbrica">
            <TextInput value={gate.rubric ?? ''} onCommit={(rubric) => setGate({ ...gate, rubric: rubric.trim() || undefined })} />
          </Field>
        </>
      )}
    </fieldset>
  );
}

/** Switching type keeps what still applies; a command gate needs a command to be valid. */
function newGate(type: WorkflowPhase['gate']['type'], old: WorkflowPhase['gate']): WorkflowPhase['gate'] {
  if (type === 'human') return { type, auto_if: old.auto_if };
  if (type === 'command') return { type, command: old.command ?? 'npm test' };
  if (type === 'eval') return { type, threshold: old.threshold ?? 0.8, rubric: old.rubric };
  return { type };
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="wf-field">
      <span className="muted xsmall">{label}</span>
      {children}
    </label>
  );
}

function TextInput({ value, onCommit, mono, placeholder }: { value: string; onCommit: (v: string) => void; mono?: boolean; placeholder?: string }) {
  return (
    <input
      key={value}
      type="text"
      className={mono ? 'mono' : undefined}
      defaultValue={value}
      placeholder={placeholder}
      onBlur={(e) => e.target.value !== value && onCommit(e.target.value)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}

/** A comma-separated list in one input. */
function ListField({ label, items, onCommit }: { label: string; items: string[]; onCommit: (items: string[]) => void }) {
  const text = items.join(', ');
  return (
    <Field label={label}>
      <TextInput
        mono
        value={text}
        placeholder="separadas por comas"
        onCommit={(v) =>
          onCommit(
            v
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean),
          )
        }
      />
    </Field>
  );
}
