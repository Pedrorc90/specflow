import { useEffect, useState } from 'react';
import type { DigestArtifact } from '../../core/spec/digest';
import { StatTile } from '../components/ui';
import { call } from '../rpc';
import type { ArtifactViewProps } from './registry';

type Branch = 'merge' | 'keep' | 'discard';

const CLOSED_TEXT: Record<Branch, string> = {
  merge: 'rama fusionada',
  keep: 'rama conservada para fusionarla tú',
  discard: 'rama descartada',
};

/** Digest: what changed, for whoever reviews it; and closing the spec (what happens to the run branch). */
export function DigestView({ json, run, runRef }: ArtifactViewProps) {
  const d = json as DigestArtifact;
  const pendingDesign = d.deviations.some((x) => !x.designUpdated);
  const [busy, setBusy] = useState<string>();

  const act = (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    fn().then(
      () => setBusy(undefined),
      () => setBusy(undefined),
    );
  };

  return (
    <div className="split">
      <section className="split-main">
        <div className="card">
          <div className="row">
            <h2 className="grow">En una frase</h2>
            <button type="button" className="secondary small-btn" onClick={() => void call('copyPr', runRef)}>
              Copiar como PR
            </button>
          </div>
          <p className="one-liner">{d.oneLiner}</p>
          <div className="stats">
            <StatTile label="Tareas" value={d.stats.tasks} />
            <StatTile label="Requisitos" value={d.stats.requirements} tone={ratioTone(d.stats.requirements)} />
            <StatTile label="Líneas" value={`+${d.stats.added} −${d.stats.removed}`} hint={`${d.stats.files} ficheros`} />
            <StatTile label="Tests" value={`${d.stats.tests} ✓`} />
          </div>
        </div>

        <div className="card">
          <div className="row">
            <h2 className="grow">Desvíos del diseño</h2>
            {pendingDesign && (
              <button type="button" className="secondary small-btn" disabled={busy === 'design'} onClick={() => act('design', () => call('updateDesign', runRef))}>
                Actualizar diseño
              </button>
            )}
          </div>
          {d.deviations.length === 0 ? (
            <p className="tone-ok small">✓ Se implementó tal como se diseñó.</p>
          ) : (
            <ul className="gaps">
              {d.deviations.map((x, i) => (
                <li key={i} className="small">
                  <span className="tone-warn">● {x.description}</span>
                  {x.designUpdated && <span className="chip"> anotado en el diseño</span>}
                  <div className="muted xsmall">{x.reason}</div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <List title="Para quien lo revise" items={d.reviewerNotes} />
        <div className="card">
          <h2>Deuda / siguientes pasos</h2>
          {d.debt.length === 0 ? (
            <p className="muted small">Nada pendiente.</p>
          ) : (
            <ul className="checklist">
              {d.debt.map((x, i) => (
                <li key={i} className="small">
                  ▢ {x.title} {x.outOfScope && <span className="muted xsmall">(fuera de alcance)</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
        {d.learnings.length > 0 && <Learnings repoId={runRef.repoId} learnings={d.learnings} />}
      </section>

      <aside className="split-side">
        <CloseSpec run={run} runRef={runRef} busy={busy} act={act} />
        <section className="card">
          <h2>Trazabilidad</h2>
          <p className="muted xsmall">Requisito → código</p>
          <ul className="coverage">
            {d.traceability.map((t) => (
              <li key={t.requirement}>
                <strong className="small">{t.requirement}</strong>
                <span className="grow small mono">{t.files.join(', ') || '—'}</span>
              </li>
            ))}
          </ul>
        </section>
        <List title="Riesgos" items={d.risks} tone="warn" empty="✓ Ninguno señalado" />
      </aside>
    </div>
  );
}

/** Learnings proposed by the agent: editable text + target file; written to context/ only on «Añadir». */
function Learnings({ repoId, learnings }: { repoId: string; learnings: DigestArtifact['learnings'] }) {
  const [files, setFiles] = useState<string[]>([]);
  useEffect(() => {
    call('listContext', { repoId }).then(setFiles, () => setFiles([]));
  }, [repoId]);

  return (
    <div className="card">
      <h2>Aprendido → contexto</h2>
      <p className="muted xsmall">Revisa el texto: lo que añadas lo recibirá el agente en todos los runs.</p>
      <ul className="gaps">
        {learnings.map((l, i) => (
          <Learning key={i} repoId={repoId} learning={l} files={files} onAdded={(f) => setFiles((fs) => (fs.includes(f) ? fs : [...fs, f].sort()))} />
        ))}
      </ul>
    </div>
  );
}

function Learning({ repoId, learning, files, onAdded }: { repoId: string; learning: DigestArtifact['learnings'][number]; files: string[]; onAdded: (file: string) => void }) {
  const proposed = learning.targetContextFile.replace(/^context\//, '');
  const [text, setText] = useState(learning.text);
  const [file, setFile] = useState(proposed);
  const [state, setState] = useState<'idle' | 'busy' | 'added'>('idle');
  const options = files.includes(proposed) ? files : [proposed, ...files];

  const add = () => {
    setState('busy');
    call('appendContext', { repoId, file, text }).then(
      () => {
        setState('added');
        onAdded(file);
      },
      () => setState('idle'),
    );
  };

  return (
    <li className="small">
      <textarea rows={2} value={text} disabled={state !== 'idle'} onChange={(e) => setText(e.target.value)} />
      <div className="row">
        <span className="muted xsmall">→</span>
        <select value={file} disabled={state !== 'idle'} onChange={(e) => setFile(e.target.value)}>
          {options.map((f) => (
            <option key={f} value={f}>
              {f}
              {files.includes(f) ? '' : ' (nuevo)'}
            </option>
          ))}
        </select>
        <span className="grow" />
        {state === 'added' ? (
          <span className="tone-ok xsmall">✓ Añadido</span>
        ) : (
          <button type="button" className="secondary small-btn" disabled={state === 'busy' || !text.trim()} onClick={add}>
            Añadir
          </button>
        )}
      </div>
    </li>
  );
}

function CloseSpec({ run, runRef, busy, act }: Pick<ArtifactViewProps, 'run' | 'runRef'> & { busy?: string; act: (key: string, fn: () => Promise<unknown>) => void }) {
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const close = (branch: Branch) => act(branch, () => call('closeRun', { ...runRef, branch }));

  if (run.closed) {
    return (
      <section className="card">
        <h2>Spec cerrado</h2>
        <p className="small tone-ok">
          ✓ {CLOSED_TEXT[run.closed.branch]}
          {run.closed.into && (
            <>
              {' '}
              en <span className="mono">{run.closed.into}</span>
            </>
          )}
          {run.closed.mergeCommit && <span className="mono muted"> ({run.closed.mergeCommit.slice(0, 7)})</span>}
        </p>
        <p className="muted xsmall">{new Date(run.closed.at).toLocaleString()}</p>
      </section>
    );
  }
  if (run.summary.status !== 'done') return null;
  if (!run.worktree) {
    return (
      <section className="card">
        <h2>Cerrar spec</h2>
        <button type="button" className="primary small-btn" disabled={!!busy} onClick={() => close('keep')}>
          Cerrar spec
        </button>
      </section>
    );
  }
  return (
    <section className="card">
      <h2>Cerrar spec</h2>
      <p className="muted xsmall">
        Rama <span className="mono">{run.worktree.branch}</span>. El worktree se elimina en los tres casos.
      </p>
      <div className="close-options">
        <button type="button" className="primary small-btn" disabled={!!busy || !run.currentBranch} onClick={() => close('merge')}>
          {busy === 'merge' ? 'Fusionando…' : `Fusionar en ${run.currentBranch ?? '…'}`}
        </button>
        <span className="muted xsmall">merge --no-ff · solo con tu checkout limpio; si hay conflictos se cancela.</span>
        <button type="button" className="secondary small-btn" disabled={!!busy} onClick={() => close('keep')}>
          Conservar la rama
        </button>
        <span className="muted xsmall">La fusionas tú (o abres un PR con «Copiar como PR»).</span>
        {confirmDiscard ? (
          <button type="button" className="danger small-btn" disabled={!!busy} onClick={() => close('discard')}>
            ¿Seguro? Borrar la rama
          </button>
        ) : (
          <button type="button" className="secondary small-btn" disabled={!!busy} onClick={() => setConfirmDiscard(true)}>
            Descartar la rama
          </button>
        )}
        <span className="muted xsmall">Borra la rama y todo lo implementado en ella.</span>
      </div>
    </section>
  );
}

function List({ title, items, tone, empty = 'Nada que señalar.' }: { title: string; items: string[]; tone?: string; empty?: string }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {items.length === 0 ? (
        <p className={`small ${tone ? 'tone-ok' : 'muted'}`}>{empty}</p>
      ) : (
        <ul className="gaps">
          {items.map((t, i) => (
            <li key={i} className={`small ${tone ? `tone-${tone}` : ''}`}>
              {tone ? '⚠ ' : ''}
              {t}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** "3/4" → warn when not complete. */
function ratioTone(ratio: string): 'ok' | 'warn' | undefined {
  if (!ratio.includes('/')) return undefined; // «—»: nothing to cover
  const [a, b] = ratio.split('/').map(Number);
  return a === b ? 'ok' : 'warn';
}
