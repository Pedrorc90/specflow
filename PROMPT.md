# Prompt para Claude Code — Specflow (extensión VS Code, "AI factory")

> Copia todo este fichero como primer mensaje en Claude Code, con la carpeta `specflow-kit/` dentro del repo nuevo.

---

Vamos a construir **Specflow**, una extensión de VS Code de desarrollo guiado por especificaciones (en la línea de Kiro) que evolucionará a una **"AI factory"**: un motor genérico que ejecuta **workflows declarativos** (Feature, Bugfix, Migración…) donde cada fase la hace un agente y la valida una gate.

## Recursos (léelos todos antes de planificar)

- `specflow-kit/docs/ARCHITECTURE.md` — arquitectura, módulos y decisiones técnicas.
- `specflow-kit/docs/WORKFLOW_SPEC.md` — formato YAML de workflows, fases, gates, transiciones.
- `specflow-kit/docs/RUN_STATE.md` — estructura en disco de un run y su `state.json`.
- `specflow-kit/docs/ARTIFACT_SCHEMAS.md` — esquemas JSON de los artefactos (requisitos, diseño, tareas, digest).
- `specflow-kit/docs/UI_GUIDE.md` — mapa de pantallas, tokens visuales y componentes.
- `specflow-kit/examples/workflows/feature.yaml` y `bugfix.yaml` — los dos primeros workflows.
- `specflow-kit/design/*.html` — **mockups de referencia** (HTML estático, ábrelos en navegador). Son la fuente de verdad visual: replica layout, jerarquía y estados, no el markup literal.

## Principios no negociables

1. **El workflow es datos, no código.** Nada en el motor puede conocer "Requisitos" o "Diseño" por nombre. Añadir un workflow nuevo = añadir un YAML (+ opcionalmente una vista).
2. **Artefactos con esquema.** Cada fase produce un `.md` legible **y** un `.json` validado contra su esquema. La UI pinta el JSON; el `.md` es para humanos y git.
3. **Los diagramas dependen del diseño.** Se generan a partir de `design.json` (components / flows / entities / states): solo se ofrecen los tipos de diagrama para los que hay datos. Render con Mermaid generado desde el JSON.
4. **Todo el estado vive en el repo** (`.specflow/`), es reanudable y auditable. Nada crítico solo en memoria.
5. **Humano en el bucle mediante gates**, nunca con lógica ad hoc en pantallas.
6. **Aislamiento:** la fase de implementación trabaja en un `git worktree` propio por run.

## Stack

- Extensión: TypeScript, API de VS Code, `esbuild`.
- UI: un único **webview React + Vite** con router interno (Factory, Run/fase, Workflow editor, Contexto). Estilos con variables CSS que mapeen a `--vscode-*` cuando exista equivalente (ver UI_GUIDE).
- Validación: `zod` (o `ajv` si usamos JSON Schema puro) · YAML: `yaml`.
- Agentes: **Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`) detrás de una interfaz `AgentRuntime` para poder añadir otros proveedores.
- Git: `simple-git` para worktrees.
- Tests: `vitest` para el core; `@vscode/test-electron` solo para humo.

## Cómo quiero que trabajes

1. Lee los recursos y devuélveme **un plan** (estructura de carpetas, interfaces principales en TS, riesgos, preguntas abiertas). **No escribas código hasta que lo apruebe.**
2. Implementa por hitos. Al final de cada hito: tests en verde, una demo reproducible (comandos exactos) y **para** a que lo revise.
3. Mantén `core/` (motor, sin dependencias de `vscode`) separado de `extension/` (adaptadores VS Code) y `webview/` (UI). El core debe poder testearse sin VS Code.
4. Commits pequeños con mensajes claros. No añadas dependencias fuera del stack sin preguntar.

## Hitos

**H1 — Motor y modelo (sin IA real)**
- Loader + validador de workflows YAML (`WORKFLOW_SPEC.md`), con errores legibles.
- `RunEngine`: crear run, avanzar fase, evaluar gate, transiciones (incl. `on_fail` / reintentos), persistencia en `.specflow/runs/<id>/state.json`, reanudar.
- `AgentRuntime` con una implementación **fake** que devuelve artefactos de ejemplo válidos.
- Tests del motor con `feature.yaml` y `bugfix.yaml`.

**H2 — Extensión y UI base**
- Comandos: `Specflow: Open Factory`, `New Run`, `Resume Run`.
- Webview con: **Factory** (`design/Factory.html`), cabecera de run con **stepper de fases generado desde el workflow** (ver cualquier pantalla de fase), y vista genérica de artefacto (JSON → tarjetas) como fallback.
- Bandeja "Esperan tu decisión" alimentada por gates `human` pendientes.

**H3 — Feature workflow end-to-end con Claude**
- `ClaudeAgentRuntime` con el SDK: prompts por fase en `.specflow/prompts/`, contexto del proyecto inyectado, skills y herramientas declaradas por fase.
- Vistas: Captura (`Captura.html`), Requisitos (`Requisitos.html`), Diseño con diagramas derivados (`Diseno.html`), Tareas/Resumen (`SpecVisual.html`).

**H4 — Implementación y Digest**
- Worktree por run, ejecución de tareas por dependencias, revisión por tarea con diff, detección de desvíos respecto a `design.json`, permisos (`Implementacion.html`).
- Digest con desvíos, trazabilidad requisito→código y deuda (`Digest.html`); hook que propone actualizar el contexto.

**H5 — Factory**
- Editor de workflows (YAML + vista visual, `Workflow.html`), Contexto del proyecto y hooks (`Contexto.html`), métricas básicas (aceptación a la primera, coste, tiempo por fase).

Empieza por el paso 1: lee todo y dame el plan.
