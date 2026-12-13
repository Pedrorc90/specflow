import { call } from '../rpc';

interface DiffLine {
  kind: 'add' | 'del' | 'ctx' | 'hunk';
  text: string;
  oldNo?: number;
  newNo?: number;
}

interface FileDiff {
  path: string;
  oldPath?: string;
  status: 'added' | 'deleted' | 'renamed' | 'modified' | 'binary';
  lines: DiffLine[];
  added: number;
  removed: number;
}

/** Lines shown per file before truncating; the rest is one click away in the editor. */
const MAX_LINES = 1500;

/** Parses `git diff` output (unified, no color) into files and numbered lines. */
export function parseUnifiedDiff(diff: string): FileDiff[] {
  const files: FileDiff[] = [];
  let file: FileDiff | undefined;
  let oldNo = 0;
  let newNo = 0;
  for (const raw of diff.split('\n')) {
    const header = /^diff --git a\/(.+) b\/(.+)$/.exec(raw);
    if (header) {
      file = { path: header[2]!, status: 'modified', lines: [], added: 0, removed: 0 };
      if (header[1] !== header[2]) file.oldPath = header[1];
      files.push(file);
      continue;
    }
    if (!file) continue;
    if (raw.startsWith('new file mode')) file.status = 'added';
    else if (raw.startsWith('deleted file mode')) file.status = 'deleted';
    else if (raw.startsWith('rename from')) file.status = 'renamed';
    else if (raw.startsWith('Binary files')) file.status = 'binary';
    else if (raw.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
      oldNo = Number(m?.[1] ?? 0);
      newNo = Number(m?.[2] ?? 0);
      file.lines.push({ kind: 'hunk', text: raw });
    } else if (raw.startsWith('+') && !raw.startsWith('+++')) {
      file.lines.push({ kind: 'add', text: raw.slice(1), newNo: newNo++ });
      file.added++;
    } else if (raw.startsWith('-') && !raw.startsWith('---')) {
      file.lines.push({ kind: 'del', text: raw.slice(1), oldNo: oldNo++ });
      file.removed++;
    } else if (raw.startsWith(' ')) {
      file.lines.push({ kind: 'ctx', text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ });
    }
  }
  return files;
}

const STATUS_LABEL: Record<FileDiff['status'], string> = {
  added: 'nuevo',
  deleted: 'borrado',
  renamed: 'renombrado',
  modified: '',
  binary: 'binario',
};

/** Unified diff, one collapsible block per file. `outside` marks files no design component lists. */
export function DiffView({ repoId, diff, worktreePath, outside = [] }: { repoId: string; diff: string; worktreePath: string; outside?: string[] }) {
  const files = parseUnifiedDiff(diff);
  if (!files.length) return <p className="muted small">La tarea no cambió ningún fichero.</p>;
  return (
    <div className="diff">
      {files.map((f) => {
        const shown = f.lines.slice(0, MAX_LINES);
        return (
          <details key={f.path} className="diff-file" open={f.lines.length <= 400}>
            <summary>
              <span className="mono small grow">
                {f.oldPath ? `${f.oldPath} → ` : ''}
                {f.path}
              </span>
              {STATUS_LABEL[f.status] && <span className="chip">{STATUS_LABEL[f.status]}</span>}
              {outside.includes(f.path) && <span className="chip chip-warn">fuera del diseño</span>}
              <span className="small tone-ok">+{f.added}</span>
              <span className="small tone-err">−{f.removed}</span>
              {f.status !== 'deleted' && (
                <button
                  type="button"
                  className="link xsmall"
                  onClick={(e) => {
                    e.preventDefault();
                    void call('openFile', { repoId, path: `${worktreePath}/${f.path}` });
                  }}
                >
                  abrir
                </button>
              )}
            </summary>
            <table className="diff-table">
              <tbody>
                {shown.map((l, i) =>
                  l.kind === 'hunk' ? (
                    <tr key={i} className="diff-hunk">
                      <td colSpan={3} className="mono xsmall">
                        {l.text}
                      </td>
                    </tr>
                  ) : (
                    <tr key={i} className={`diff-${l.kind}`}>
                      <td className="diff-no">{l.oldNo ?? ''}</td>
                      <td className="diff-no">{l.newNo ?? ''}</td>
                      <td className="diff-code mono">
                        <span aria-hidden="true">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
                        {l.text}
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
            {f.lines.length > MAX_LINES && <p className="muted xsmall">… {f.lines.length - MAX_LINES} líneas más: ábrelo en el editor.</p>}
          </details>
        );
      })}
    </div>
  );
}
