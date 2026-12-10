import type { ReactNode } from 'react';
import type { ArtifactViewProps } from './registry';

type Obj = Record<string, unknown>;

const isScalar = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Humanizes camelCase / snake_case keys: `outOfScope` → "Out of scope". */
function humanize(key: string): string {
  const s = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function scalarText(v: unknown): ReactNode {
  if (typeof v === 'boolean') return v ? '✓ sí' : '✕ no';
  if (typeof v === 'number' && v > 0 && v < 1) return `${v} (${Math.round(v * 100)}%)`;
  if (v === null || v === '') return <span className="muted">—</span>;
  return String(v);
}

/** Title of an array item: `id · title` when present, else name/text/description. */
function itemTitle(o: Obj, index: number): { title: string; used: string[] } {
  const id = o.id ?? o.name;
  const label = ['title', 'text', 'description', 'message'].find((k) => typeof o[k] === 'string');
  const used = [o.id !== undefined ? 'id' : o.name !== undefined ? 'name' : '', label ?? ''].filter(Boolean);
  if (id !== undefined && label) return { title: `${String(id)} · ${String(o[label])}`, used };
  if (id !== undefined) return { title: String(id), used };
  if (label) return { title: String(o[label]), used };
  return { title: `#${index + 1}`, used };
}

function Value({ value }: { value: unknown }): ReactNode {
  if (isScalar(value)) return <span>{scalarText(value)}</span>;
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="muted">—</span>;
    if (value.every(isScalar))
      return (
        <span className="chips">
          {value.map((v, i) => (
            <span key={i} className="chip">
              {String(v)}
            </span>
          ))}
        </span>
      );
    return (
      <div className="items">
        {value.map((v, i) => (isObj(v) ? <ItemCard key={i} item={v} index={i} /> : <Value key={i} value={v} />))}
      </div>
    );
  }
  if (isObj(value)) return <Fields obj={value} />;
  return null;
}

function Fields({ obj, skip = [] }: { obj: Obj; skip?: string[] }) {
  const entries = Object.entries(obj).filter(([k]) => !skip.includes(k));
  if (!entries.length) return null;
  return (
    <dl className="fields">
      {entries.map(([k, v]) => (
        <div key={k} className={isScalar(v) || (Array.isArray(v) && v.every(isScalar)) ? 'field' : 'field block'}>
          <dt>{humanize(k)}</dt>
          <dd>
            <Value value={v} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function ItemCard({ item, index }: { item: Obj; index: number }) {
  const { title, used } = itemTitle(item, index);
  return (
    <article className="item-card">
      <h3>{title}</h3>
      <Fields obj={item} skip={used} />
    </article>
  );
}

/** Fallback view for any artifact: scalars in a summary card, arrays of objects as one card per item. */
export function GenericArtifact({ json }: ArtifactViewProps) {
  if (!isObj(json)) return <Value value={json} />;
  const entries = Object.entries(json).filter(([k]) => k !== 'schema');
  const simple = entries.filter(([, v]) => isScalar(v) || (Array.isArray(v) && v.every(isScalar)));
  const complex = entries.filter(([, v]) => !simple.some(([, s]) => s === v));

  return (
    <div className="artifact">
      {simple.length > 0 && (
        <section className="card">
          <Fields obj={Object.fromEntries(simple)} />
        </section>
      )}
      {complex.map(([k, v]) => (
        <section key={k} className="artifact-section">
          <h2>
            {humanize(k)} {Array.isArray(v) && <span className="muted small">{v.length}</span>}
          </h2>
          <Value value={v} />
        </section>
      ))}
    </div>
  );
}
