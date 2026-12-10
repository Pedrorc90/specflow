# Guía de UI

Los mockups de `design/` son estáticos y usan colores fijos de tema oscuro. En la extensión:
usa variables CSS propias que hagan fallback a las de VS Code para que funcione en temas claros.

## Tokens

| Token | Mockup | Mapear a |
|---|---|---|
| `--sf-bg` | `#1e1f22` | `--vscode-editor-background` |
| `--sf-panel` | `#232427` | `--vscode-sideBar-background` |
| `--sf-card` | `#26282c` | derivar de `--sf-bg` (+4% luz) |
| `--sf-border` | `#34363c` / `#3a3c40` | `--vscode-panel-border` |
| `--sf-text` | `#cfd2d8` | `--vscode-foreground` |
| `--sf-text-strong` | `#e6e8ec` | — |
| `--sf-muted` | `#8b8f97` | `--vscode-descriptionForeground` |
| `--sf-accent` | `#7aa2ff` (configurable) | `--vscode-focusBorder` o ajuste del usuario |
| `--sf-ok` | `#8fd1a8` / fondo `#233328` | `--vscode-testing-iconPassed` |
| `--sf-warn` | `#d9b56a` / fondo `#2c2a22` | `--vscode-editorWarning-foreground` |
| `--sf-err` | `#e58c8c` | `--vscode-errorForeground` |

Tipografía: Inter para UI (o `--vscode-font-family`), JetBrains Mono para código (`--vscode-editor-font-family`). Radios 6–10 px. Densidad de VS Code: texto base 13 px.

## Mapa de pantallas → vistas

| Mockup | Ruta del webview | Vistas (ViewRegistry) |
|---|---|---|
| `Factory.html` | `/` | inbox de gates, tabla de runs, catálogo de workflows, KPIs |
| `Workflow.html` | `/workflows/:id` | editor visual + YAML, panel de fase |
| `Captura.html` | `/runs/:id/capture` | `interview`, `capture-summary` |
| `Requisitos.html` | `/runs/:id/requirements` | `requirements-cards`, `capture-coverage`, `context-conflicts` |
| `Diseno.html` | `/runs/:id/design` | `diagrams`, `design-impact`, `design-risks` |
| `SpecVisual.html` | `/runs/:id/tasks` | `spec-overview`, `tasks-board` |
| `Implementacion.html` | `/runs/:id/implement` | `task-queue`, `diff-review`, `agent-activity` |
| `Digest.html` | `/runs/:id/digest` | `digest` |
| `Contexto.html` | `/context` | tarjetas de contexto, mapa del repo, hooks |
| `Main.html` | — | integración nativa: TreeView lateral, CodeLens "▶ Ejecutar tarea" en tasks.md, barra de estado, chat participant `@specflow` |

## Componentes compartidos

- **RunHeader + PhaseStepper**: generado desde `workflow.phases` + `state.phases` (hecho ✓, actual numerado con acento, pendiente gris). Etiqueta "Workflow: <name>" a la izquierda.
- **GateBar**: acciones de la gate actual (Aprobar / Pedir cambios / Ver markdown), siempre arriba a la derecha.
- **Card**, **StatTile**, **Chip/Pill**, **StatusDot**, **DiffView**, **MermaidDiagram** (con nodos clicables → fichero/requisito).
- Toggle **Visual / Markdown** en cada artefacto.

Accesibilidad: botones reales, foco visible, contraste AA, nada comunicado solo con color (iconos ✓ ⚠ ●).
