import { useEffect, useState } from 'react';
import type { RpcMethods, WorkflowSummary } from '../../shared/protocol';
import { newRunErrors } from '../../shared/new-run';
import { Link } from '../link';
import { factoryPath, navigate, runPath } from '../router';
import { call } from '../rpc';
import { useRepos } from '../useRepos';

/** Repo, workflow, the inputs that workflow needs and the description the agents read. */
export function NewRun({ repoId: presetRepo, workflowId: presetWorkflow }: { repoId?: string; workflowId?: string }) {
  const repos = useRepos()?.filter((r) => r.available);
  const [chosenRepo, setChosenRepo] = useState(presetRepo);
  const [chosenWorkflow, setChosenWorkflow] = useState(presetWorkflow);
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>();
  const [values, setValues] = useState<Record<string, string>>({});
  const [description, setDescription] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [commands, setCommands] = useState<RpcMethods['projectCommands']['result']>();

  const repoId = repos?.find((r) => r.id === chosenRepo)?.id ?? repos?.[0]?.id;
  useEffect(() => {
    if (!repoId) return;
    let alive = true;
    setWorkflows(undefined);
    setCommands(undefined);
    call('projectCommands', { repoId }).then((c) => alive && setCommands(c), () => undefined);
    call('listWorkflows', { repoId }).then(
      (w) => alive && (setWorkflows(w), setFailure(undefined)),
      (e: Error) => alive && (setWorkflows([]), setFailure(e.message)),
    );
    return () => {
      alive = false;
    };
  }, [repoId]);

  if (!repos) return <div className="page muted">Cargando…</div>;
  if (!repoId) {
    return (
      <div className="page">
        <Link to={factoryPath()}>← Inicio</Link>
        <p>Primero registra un repo: «+ Añadir repo» en Inicio.</p>
      </div>
    );
  }

  const workflow = workflows?.find((w) => w.id === chosenWorkflow) ?? workflows?.[0];
  const inputs = workflow?.inputs ?? [];
  const input = Object.fromEntries(inputs.map((k) => [k, values[k] ?? '']));
  const errors = newRunErrors(inputs, input, description);
  const shown = tried ? errors : {};

  const submit = () => {
    setTried(true);
    if (!workflow || Object.keys(errors).length) return;
    setBusy(true);
    call('newRun', { repoId, workflowId: workflow.id, input, description }).then(
      (runId) => navigate(runPath({ repoId, runId })),
      (e: Error) => {
        setBusy(false);
        setFailure(e.message);
      },
    );
  };

  return (
    <div className="page">
      <Link to={factoryPath(presetRepo)}>← Inicio</Link>
      <h1>Nuevo run</h1>
      <form
        className="card new-run"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="field">
          <label htmlFor="new-repo">Repo</label>
          <select id="new-repo" value={repoId} onChange={(e) => setChosenRepo(e.target.value)}>
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="new-workflow">Workflow</label>
          <select id="new-workflow" value={workflow?.id ?? ''} disabled={!workflow} onChange={(e) => setChosenWorkflow(e.target.value)}>
            {workflows?.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          {workflow && (
            <span className="muted small">
              {workflow.description} {workflow.phases.map((p) => p.name).join(' → ')}
            </span>
          )}
        </div>
        {commands && (
          <div className="field">
            <span className="muted small">Comandos del proyecto</span>
            {'source' in commands ? (
              <span className="small">
                {commands.source} · <code>{commands.test}</code>
              </span>
            ) : (
              <pre className="tone-err small" style={{ whiteSpace: 'pre-wrap' }}>
                {commands.error}
              </pre>
            )}
          </div>
        )}
        {inputs.map((key) => (
          <div key={key} className="field">
            <label htmlFor={`new-${key}`}>{key}</label>
            <input
              id={`new-${key}`}
              value={values[key] ?? ''}
              aria-invalid={!!shown[key]}
              aria-describedby={shown[key] ? `new-${key}-error` : undefined}
              onChange={(e) => setValues({ ...values, [key]: e.target.value })}
            />
            <FieldError id={`new-${key}-error`} text={shown[key]} />
          </div>
        ))}
        <div className="field">
          <label htmlFor="new-description">Descripción</label>
          <textarea
            id="new-description"
            rows={5}
            value={description}
            placeholder="La idea o el bug, tal como se lo contarías a un compañero: lo leen los agentes."
            aria-invalid={!!shown.description}
            aria-describedby={shown.description ? 'new-description-error' : undefined}
            onChange={(e) => setDescription(e.target.value)}
          />
          <FieldError id="new-description-error" text={shown.description} />
        </div>
        {failure && (
          <p role="alert" className="tone-err small" style={{ whiteSpace: 'pre-wrap' }}>
            ✕ {failure}
          </p>
        )}
        <div className="row">
          <button type="submit" className="primary" disabled={busy || !workflow}>
            {busy ? 'Creando…' : 'Crear run'}
          </button>
          <button type="button" className="secondary" onClick={() => navigate(factoryPath(presetRepo))}>
            Cancelar
          </button>
        </div>
      </form>
    </div>
  );
}

function FieldError({ id, text }: { id: string; text?: string }) {
  return text ? (
    <span id={id} className="tone-err small">
      ✕ {text}
    </span>
  ) : null;
}
