import { useState } from 'react';
import { newRunErrors } from '../../shared/new-run';

/** What a test run needs: the inputs of the draft and a description; it runs with fake agents. */
export function TestRunForm({ inputs, onStart, onCancel }: { inputs: string[]; onStart: (input: Record<string, string>, description: string) => Promise<void>; onCancel: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(inputs.map((k) => [k, 'prueba'])));
  const [description, setDescription] = useState('Prueba del borrador del workflow');
  const [error, setError] = useState<string>();
  const [starting, setStarting] = useState(false);
  const errors = newRunErrors(inputs, values, description);

  const start = async () => {
    setStarting(true);
    setError(undefined);
    try {
      await onStart(values, description);
    } catch (e) {
      setError((e as Error).message);
      setStarting(false);
    }
  };

  return (
    <form
      className="card test-run-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!Object.keys(errors).length) void start();
      }}
    >
      <div className="row">
        <strong className="grow">Probar el workflow</strong>
        <span className="muted small">Agentes de prueba: sin coste real. Deja una rama hasta que cierres el run.</span>
      </div>
      {inputs.map((key) => (
        <label key={key} className="wf-field">
          <span className="muted xsmall mono">{key}</span>
          <input type="text" value={values[key] ?? ''} onChange={(e) => setValues({ ...values, [key]: e.target.value })} aria-invalid={Boolean(errors[key])} />
          {errors[key] && <span className="tone-err xsmall">{errors[key]}</span>}
        </label>
      ))}
      <label className="wf-field">
        <span className="muted xsmall">Descripción</span>
        <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} aria-invalid={Boolean(errors.description)} />
        {errors.description && <span className="tone-err xsmall">{errors.description}</span>}
      </label>
      {error && (
        <p role="alert" className="notice notice-err">
          {error}
        </p>
      )}
      <div className="row">
        <span className="grow" />
        <button type="button" className="secondary" onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="primary" disabled={starting || Object.keys(errors).length > 0}>
          {starting ? 'Arrancando…' : 'Probar'}
        </button>
      </div>
    </form>
  );
}
