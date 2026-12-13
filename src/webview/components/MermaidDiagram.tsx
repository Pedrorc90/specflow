import { useEffect, useId, useRef, useState } from 'react';

type Mermaid = typeof import('mermaid').default;
let mermaidPromise: Promise<Mermaid> | undefined;

/** Mermaid themed from the VS Code palette, or from the web's (theme.css) in a browser; loaded once, only when a diagram is shown. */
function loadMermaid(): Promise<Mermaid> {
  mermaidPromise ??= import('mermaid').then(({ default: mermaid }) => {
    const css = getComputedStyle(document.body);
    const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    const fg = v('--vscode-editor-foreground', '#e6e8ec');
    const bg = v('--vscode-editor-background', '#1e1f22');
    const box = v('--vscode-editorWidget-background', '#26282c');
    const border = v('--vscode-panel-border', '#34363c');
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'base',
      fontFamily: v('--vscode-font-family', 'Inter, system-ui, sans-serif'),
      themeVariables: {
        background: bg,
        primaryColor: box,
        primaryTextColor: fg,
        primaryBorderColor: border,
        lineColor: v('--vscode-descriptionForeground', '#8b8f97'),
        textColor: fg,
        actorBkg: box,
        actorBorder: border,
        actorTextColor: fg,
        signalColor: fg,
        signalTextColor: fg,
        labelBoxBkgColor: bg,
        noteBkgColor: box,
        noteTextColor: fg,
      },
    });
    return mermaid;
  });
  return mermaidPromise;
}

interface Props {
  code: string;
  /** Mermaid node id → value passed to onNodeClick (flowcharts only). */
  nodes?: Record<string, string>;
  onNodeClick?: (value: string) => void;
}

/** Renders Mermaid code to SVG. A syntax error shows the message and the source instead of breaking the view. */
export function MermaidDiagram({ code, nodes = {}, onNodeClick }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const domId = `m${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const [error, setError] = useState<string>();

  useEffect(() => {
    let alive = true;
    setError(undefined);
    loadMermaid()
      .then((m) => m.render(domId, code))
      .then(({ svg }) => {
        const host = ref.current;
        if (!alive || !host) return;
        host.innerHTML = svg;
        if (!onNodeClick) return;
        // Flowchart nodes render as <g class="node …" id="<diagramId>-flowchart-<nodeId>-<n>">.
        for (const g of host.querySelectorAll<SVGGElement>('g.node')) {
          const nodeId = /flowchart-(.+)-\d+$/.exec(g.id)?.[1];
          const value = nodeId ? nodes[nodeId] : undefined;
          if (!value) continue;
          g.classList.add('clickable');
          g.setAttribute('role', 'button');
          g.setAttribute('tabindex', '0');
          g.addEventListener('click', () => onNodeClick(value));
          g.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && onNodeClick(value));
        }
      })
      .catch((e: unknown) => {
        if (!alive) return;
        document.getElementById(domId)?.remove(); // Mermaid leaves its error SVG in <body>
        setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
    // nodes/onNodeClick are derived from `code`; re-rendering on their identity would flicker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, domId]);

  if (error) {
    return (
      <div className="notice notice-err" role="alert">
        <strong>✕ No se pudo dibujar el diagrama</strong>
        <pre className="xsmall">{error}</pre>
        <details>
          <summary className="small">Código Mermaid</summary>
          <pre className="xsmall">{code}</pre>
        </details>
      </div>
    );
  }
  return <div ref={ref} className="mermaid-host" aria-busy={!ref.current?.innerHTML} />;
}
