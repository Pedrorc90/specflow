# Specflow — Roadmap

Spec: `PROMPT.md` + `specflow-kit/` (docs, mockups, workflows de ejemplo). Uso personal: UI en español, sin i18n.

## Hitos
- [x] H1 — Motor y modelo: loader YAML, expr `auto_if`, esquemas JSON (ajv), RunStore, RunEngine, FakeRuntime, demo (`npm run demo -- feature|bugfix`)
- [x] H2 — Extensión y UI base: comandos, webview React (Factory, vista de run, stepper, GateBar, vista genérica)
- [ ] H2 — Smoke test con `@vscode/test-electron`
- [x] H3a — ClaudeCliRuntime (`claude -p`), prompts por rol, sesión por fase, log «Specflow · agente»
- [x] H3b — Pantalla Captura: responder los `gaps` en la UI (rehace la fase en la misma sesión)
- [x] H3c — Vistas Requisitos y Tareas; trazabilidad captura→req→tarea en `core/spec/coverage.ts`
- [x] H3d — Vista Diseño: diagramas Mermaid derivados de `design.json` (`core/spec/diagrams.ts`)
- [ ] H3 — Plantillas `.md.hbs` (hoy render genérico JSON→md)
- [ ] H3 — «Pedir otro diagrama» (necesita agente; se movió a H5)
- [ ] H4 — Worktree por run, DAG de tareas, diff review, desvíos, Digest ← siguiente
- [ ] H5 — Editor de workflows, Contexto/hooks, métricas (KPIs del mockup)

## Pendiente de decidir
- 🟡 `skills` del YAML aún no se pasan al agente; `jira.read`/`sentry.read` se ignoran (sin MCP)
- Verificar con la próxima llamada real que `--disallowedTools Read(./.specflow/runs/**)` se respeta
- 🟡 Bundle del webview 5,7 MB por Mermaid: trocear (añadir `cspSource` a `script-src`) si el arranque del panel molesta
- 🟡 Comando de gate que no puede ejecutarse (ENOENT): ¿pausar en vez de reintentar/goto? (descartado por ahora)

## Decisiones cerradas
- Artefactos en JSON Schema + ajv; zod solo para tipos internos
- Un solo paquete (`src/core`, `src/extension`, `src/webview`); core sin `vscode`
- `expect_fail` vive en la gate, no en `options`
- «Pedir cambios» rehace la fase con la nota; no cuenta como `on_fail`
- Validación agotada → run `paused`; presupuesto se comprueba antes de cada fase
- Router hash propio; New Run con QuickPick/InputBox nativos y descripción obligatoria
- Agentes = `claude -p` (login de Claude Code), no Agent SDK; headless con log en panel Output
- Sesión nueva por fase; `--resume` solo dentro de la fase (reintentos, «Pedir cambios»); `goto` la descarta
- Artefactos con textos en español; código e identificadores en inglés
- Gates por fase, no por requisito: dudas/huecos se responden con una nota que rehace la fase
- Mermaid (dependencia) para diagramas; el LLM nunca escribe Mermaid

## Trampas técnicas
- El webview de VS Code intercepta `<a href="#…">`: usar `<Link>` (button)
- Extensión en CJS (`dist/extension.cjs`) aunque el paquete es ESM
- Windows: códigos de salida llegan como uint32; `rename` atómico con reintentos
- Windows: shims `.cmd` solo vía cmd.exe con escapado tipo cross-spawn; texto multilínea por fichero/stdin, nunca por argv
- Mermaid: escapar etiquetas en una sola pasada (`#quot;`, `#59;`…) o se re-escapan las entidades
- Vistas dentro de `ErrorBoundary`: un artefacto raro no deja el panel en blanco
- Repo de prueba: `scratchpad/demo-repo` (efímero), con `fake-test.mjs`
