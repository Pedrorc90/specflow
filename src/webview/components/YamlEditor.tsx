import { useRef } from 'react';
import type { WorkflowProblem } from '../../shared/protocol';

/**
 * Plain textarea with line numbers; lines with an error are marked in the gutter.
 * Clicking a problem below puts the cursor on its line.
 */
export function YamlEditor({ value, onChange, errors, warnings }: { value: string; onChange: (v: string) => void; errors: WorkflowProblem[]; warnings: WorkflowProblem[] }) {
  const text = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const lineCount = value.split('\n').length;
  const bad = new Set(errors.flatMap((e) => (e.line ? [e.line] : [])));

  const goTo = (line: number) => {
    const area = text.current;
    if (!area) return;
    const start = value.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
    area.focus();
    area.setSelectionRange(start, start);
    const lineHeight = parseFloat(getComputedStyle(area).lineHeight) || 18;
    area.scrollTop = Math.max(0, (line - 4) * lineHeight);
  };

  const problem = (p: WorkflowProblem, kind: 'err' | 'warn') => (
    <li key={`${kind}${p.line}${p.path}${p.message}`}>
      <button type="button" className={`link-btn tone-${kind}`} disabled={!p.line} onClick={() => p.line && goTo(p.line)}>
        {p.line ? `Línea ${p.line}` : 'YAML'}
      </button>{' '}
      {p.path && <span className="mono small">{p.path}</span>} {p.message}
    </li>
  );

  return (
    <div className="yaml-editor">
      <div className="card yaml-box">
        <div className="yaml-gutter mono" ref={gutter} aria-hidden="true">
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i} className={bad.has(i + 1) ? 'tone-err strong' : undefined}>
              {i + 1}
            </div>
          ))}
        </div>
        <textarea
          ref={text}
          className="yaml-text mono"
          value={value}
          spellCheck={false}
          aria-label="YAML del workflow"
          aria-invalid={errors.length > 0}
          onChange={(e) => onChange(e.target.value)}
          onScroll={(e) => gutter.current && (gutter.current.scrollTop = e.currentTarget.scrollTop)}
          onKeyDown={(e) => {
            if (e.key !== 'Tab') return; // YAML is indented with spaces
            e.preventDefault();
            const area = e.currentTarget;
            const at = area.selectionStart;
            onChange(`${value.slice(0, at)}  ${value.slice(area.selectionEnd)}`);
            requestAnimationFrame(() => area.setSelectionRange(at + 2, at + 2));
          }}
        />
      </div>
      {(errors.length > 0 || warnings.length > 0) && (
        <ul className="yaml-problems small" aria-live="polite">
          {errors.map((p) => problem(p, 'err'))}
          {warnings.map((p) => problem(p, 'warn'))}
        </ul>
      )}
    </div>
  );
}
