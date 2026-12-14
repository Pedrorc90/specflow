# Telar — Roadmap

Spec: `PROMPT.md` + `telar-kit/` (docs, mockups, workflows de ejemplo). Uso personal: UI en español, sin i18n.

## Hitos
- [x] H1 — Motor y modelo: loader YAML, expr `auto_if`, esquemas JSON (ajv), RunStore, RunEngine, FakeRuntime, demo (`npm run demo -- feature|bugfix`)
- [x] H2 — Extensión y UI base: comandos, webview React (Factory, vista de run, stepper, GateBar, vista genérica)
- [x] H2 — Smoke test con `@vscode/test-electron` (`npm run test:smoke`: desde H7c, contra un servidor aislado)
- [x] H3a — ClaudeCliRuntime (`claude -p`), prompts por rol, sesión por fase, log «Telar · agente»
- [x] H3b — Pantalla Captura: responder los `gaps` en la UI (rehace la fase en la misma sesión)
- [x] H3c — Vistas Requisitos y Tareas; trazabilidad captura→req→tarea en `core/spec/coverage.ts`
- [x] H3d — Vista Diseño: diagramas Mermaid derivados de `design.json` (`core/spec/diagrams.ts`)
- [x] H3 — Plantillas `.md.hbs` para los 8 artefactos (`templates/`; `.telar/templates` las sobrescribe; sin plantilla → render genérico)
- [ ] H3 — «Pedir otro diagrama» (necesita agente; se movió a H5)
- [x] H4a — Worktree por run (`telar/<runId>`), `worktree.setup` en el YAML
- [x] H4b — Implementación tarea a tarea por DAG, commit por tarea, `task-report@1`
- [x] H4c — Revisión por tarea con diff, ficheros fuera del diseño, descartar en cascada
- [x] H4d — Digest con cifras deterministas, copiar como PR, cerrar spec (fusionar/conservar/descartar rama)
- [ ] H4 — `parallel > 1` real (sub-worktrees por tarea); hoy secuencial
- [x] H5a — Contexto: vista `.telar/context/*.md` (abre en editor nativo) + «Aprendido → contexto» del Digest con confirmación
- [x] H5b — Workflow `refactor` («Refactor seguro»): análisis → red de seguridad (tests de caracterización) → propuesta (`design`) → tareas → implementación → digest; sin vistas ni motor nuevos salvo el commit de fase
- [x] Renombrado Specflow → Telar: código y docs
- [x] H5a — KPIs de la Factory: aceptadas a la primera, tiempo medio feature, desvíos sin anotar, uso de cada workflow
- [x] H5b·1 — Ver un workflow (`/repos/:repo/workflows/:id`): flujo, YAML, panel de fase e historial de sus 10 últimas ejecuciones
- [x] H5b·2 — Editar el YAML de un workflow: validación en vivo con línea, guardar con detección de conflicto
- [x] H5b·3a — Editar una fase desde el panel (nombre, modelo, gate, listas); mismo borrador que el YAML
- [x] H5b·3b — Añadir (bloques = fases de los workflows existentes), quitar y mover fases; «Deshacer»
- [x] H5b·4a — Runs de prueba de un borrador (`testWorkflow`): mismo repo, runtime de prueba (`fake`), marcados `test`
- [x] H5b·4b — Botón «Probar» (también sin guardar), etiqueta «prueba»; las pruebas no cuentan en KPIs, coste ni historial
- [x] H5 — Hooks: `hooks: { evento: comando }` en el YAML (run.created, gate.waiting, task.accepted, run.done/failed/closed), con `TELAR_*`; los fallidos se avisan en la pantalla del run
- [ ] H5 — «Crear spec con la deuda», «Pedir otro diagrama», diseño final vs. previsto
- [x] H7a — Servidor local (`telar serve`), CLI y varios repos; la extensión pasa a ser cliente. Demo: `npm run demo:repo`
- [x] H7b — UI web (`telar open`): transporte WebSocket, selector de repo, formulario «Nuevo run», `editorUrl`, toasts; la misma UI sirve al webview
- [x] H8a — Comandos por proyecto: `.telar/project.yaml` o detección (npm/Maven/Gradle); workflows con `{{commands.*}}` y `args`; desvíos con los `tests` del proyecto. Demo: `npm run demo:repo -- --java`
- [x] H8b — Gate `agent-review`: revisor con otro modelo, solo lectura y sesión nueva; `<fase>.review@1`; fallo → feedback, duda/error → humano. En `refactor.yaml` revisa `tasks`. Demo: `npm run demo -- refactor --review`
- [x] H8c — Sondeo de `runs/*/state.json` cada 2 s como respaldo del watcher; CI (GitHub Actions) con `typecheck` y `npm test` en ubuntu y windows; el smoke de VS Code queda fuera (descarga VS Code y necesita pantalla)
- [x] H7c — Extensión fina: abre la web (`telar.ui: panel` para el webview), gates en la barra de estado, CodeLens y diff nativo por tarea, «abrir fichero» reenviado desde la web

## Pendiente de decidir
- ⚪ Siguiente hito tras H5: sin definir (candidatos: KPI «vs semana pasada», panel de hooks en el editor, Restaurar/Duplicar)
- ⚪ Aviso de hook fallido: ¿descartable? Hoy queda para siempre en el run
- ⚪ Mensajes de validación del YAML en inglés (vienen de zod); traducirlos si molestan
- ⚪ «Restaurar el incluido» (borrar la copia del repo) y «Duplicar» workflow
- ⚪ KPIs: «+N pts vs. semana pasada» del mockup necesita guardar cuándo se acepta cada tarea; hoy no se muestra
- 🟡 Comando de gate que no puede ejecutarse (ENOENT): ¿pausar en vez de reintentar/goto? (descartado por ahora)
- ⚪ Empaquetar como app de escritorio (Tauri)
- ⚪ Publicar el binario: en npm ya existe `telar-cli` (otro proyecto, comando `telar`); hoy se instala con `npm link`
- ⚪ Baja prioridad, puede no hacerse: bundle del webview 5,7 MB por Mermaid; trocear (añadir `cspSource` a `script-src`) solo si el arranque del panel molesta

## Verificado en real
- _pendiente_ · Primer run real en Java/Maven con `claude` (lo hace Pedro)
- 2026-12-14 · Bugfix con `claude` real a través del servidor (H7): 0,29 €, fix de una línea y tests en verde. El primer intento (0,44 €) destapó que el agente no sabía qué comandos tenía permitidos; ahora se le dicen en el prompt
- 2026-12-12 · Plantillas `.md.hbs`: run Feature en la extensión (runtime `fake`, repo sandbox) hasta Digest; los `.md` salen de `templates/`
- 2026-12-11 · run Feature «descuentos» con `claude` real: Captura→fusión en 1,66 €, 13/13 tests; 0 lecturas de `.specflow/runs|worktrees` (33 tool calls)
- 2026-12-11 · «Añadir» de H5a sobre el Digest de «descuentos»: escribe en `context/*.md` (existente y nuevo) y la vista Contexto lo lista

## Decisiones cerradas
- Nombre: Telar (antes Specflow); `publisher` no cambia. Sin migración de `.specflow/`: solo hubo demos (se hizo en `2db622b` y se retiró)
- `skills` del YAML y `jira.read`/`sentry.read`: aplazado a H5 (las 3 skills no existen; hoy solo avisan, no rompen)
- Contexto se edita en el editor nativo de VS Code; «✓ Añadido» no se persiste en `digest.json` (duplicado posible, se ve en el `.md`)
- «Aprendido → contexto» propone el texto (editable) y escribe en `context/*.md` solo al confirmar
- Artefactos en JSON Schema + ajv; zod solo para tipos internos
- Un solo motor, en el servidor; CLI, extensión y web son clientes. El webview habla por `postMessage` y la extensión por WebSocket
- Solo `127.0.0.1` + token por arranque; se validan `Host` y `Origin` (los webviews no se aceptan)
- `EditorPort`: lo que depende del editor lo ejecuta el cliente que lo pidió; si es la web y hay una extensión en ese repo, abre ella
- Cola en memoria: máximo `maxConcurrentRuns` y uno por repo; al arrancar se reconstruye con los runs `running`
- Ajustes en `~/.telar/config.json` (antes, ajustes de VS Code); `TELAR_HOME` aísla tests y demos
- Un solo paquete; core y host sin `vscode`
- `expect_fail` vive en la gate, no en `options`
- «Pedir cambios» rehace la fase con la nota; no cuenta como `on_fail`
- Validación agotada → run `paused`; presupuesto se comprueba antes de cada fase
- Router hash propio con el repo en la ruta; «Nuevo run» es un formulario de la UI, y servidor y formulario comparten la validación (`shared/new-run.ts`)
- Editar un workflow incluido crea una copia en `.telar/workflows/` del repo; el `id` no cambia al guardar. Editor = `textarea`, sin dependencias
- Los cambios del panel reescriben solo el texto de los valores tocados (la librería `yaml` reformatearía todo el fichero)
- Fases se colocan con botones ← →, no arrastrando; un bloque copiado pierde `next` y `goto` de su workflow
- Run de prueba = run normal en el repo con `test: true`: su runtime es `testRuntime`, nunca el real; deja rama hasta cerrarlo
- Coste por fase: evento `agent.cost` en cada ejecución de agente (los runs anteriores no lo tienen)
- Agentes = `claude -p` (login de Claude Code), no Agent SDK; headless con log en panel Output
- Sesión nueva por fase; `--resume` solo dentro de la fase (reintentos, «Pedir cambios»); `goto` la descarta
- Artefactos con textos en español; código e identificadores en inglés
- Gates por fase, no por requisito: dudas/huecos se responden con una nota que rehace la fase
- Mermaid (dependencia) para diagramas; el LLM nunca escribe Mermaid
- git por CLI (sin simple-git); `node_modules` vía `worktree.setup`, no enlazado
- Hooks: el run espera (máx 2 min); si fallan, evento `hook.failed` y el run sigue; los runs de prueba nunca los lanzan
- Cifras del digest desde el commit de `setup`; lo que cambió `setup` se le pasa aparte al digester (sigue entrando al fusionar). «Requisitos» = problemas `P…` en Refactor, «—» en Bugfix
- Fases de código sin tareas (`reproduce`, `fix`, `safety-net`) se commitean al pasar su gate (`phase.committed`): descartar tareas no las borra
- Tareas en secuencia; el agente informa (`task-report`), el motor compone `implementation` y las cifras del digest
- Gate de fase fallida con el plan terminado → tarea de corrección (id 1001+)
- Descartar tarea = reset de la rama a su base + dependientes descartados en cascada
- Desvíos → `design.json` solo por acción humana («Actualizar diseño»)
- Cerrar spec: merge --no-ff solo con checkout limpio, aborta en conflicto; worktree siempre se borra

- Comandos por proyecto: `.telar/project.yaml` o detección (npm/Maven/Gradle); varios o ninguno → el run no arranca. Los comandos se guardan en el run al crearlo
- Gate `agent-review`: revisor con modelo distinto del de la fase (salvo `allow_same_model`), solo lectura y sesión nueva; `fail` → feedback y cuenta para `on_fail`; duda, score bajo o error → humano, nunca un pass silencioso
- Watcher de runs: `fs.watch` para la latencia y sondeo cada 2 s como respaldo, en todas las plataformas
- Acceso remoto o móvil: delegado en las funciones de Claude (sesiones remotas/Dispatch); Telar no expone nada fuera de `127.0.0.1`

## Trampas técnicas
- El webview de VS Code intercepta `<a href="#…">`: usar `<Link>` (button)
- Extensión en CJS (`dist/extension.cjs`) aunque el paquete es ESM
- Windows: códigos de salida llegan como uint32; `rename` atómico con reintentos
- Windows: shims `.cmd` solo vía cmd.exe con escapado tipo cross-spawn; texto multilínea por fichero/stdin, nunca por argv
- Mermaid: escapar etiquetas en una sola pasada (`#quot;`, `#59;`…) o se re-escapan las entidades
- Line endings: `.gitattributes` con `eol=lf`; editar con Python usando `newline=''` (si no, escribe CRLF)
- Commits internos del run con `--no-verify` y sin `node_modules`; el setup tiene su propio commit
- Worktree borrado a mano sigue «registrado» hasta `git worktree prune`: comprobar la carpeta
- El `WebSocket` de Node no emite `close` si se rechaza el handshake, solo `error`; los navegadores emiten los dos
- El token cambia en cada arranque del servidor: una pestaña abierta necesita otro `telar open`
- El diff nativo de una tarea lee los commits del repo: deja de existir si se descarta la rama y git la limpia
- El id de un run solo es único dentro de su repo: usar siempre `repoId` + `runId`
- Parar el servidor mata el árbol de procesos sin soltar el event loop: si el motor ve morir al agente, deja el run `paused` y no se reanuda
- Si el servidor muere de golpe, el agente puede seguir vivo y la reanudación lanza otro en el mismo worktree
- Vistas dentro de `ErrorBoundary`: un artefacto raro no deja el panel en blanco
- Linux: el `fs.watch` recursivo de Node vigila cada fichero por inodo; un `rename` atómico (como el de `state.json`) lo deja sordo para ese fichero. Por eso el sondeo
- Repo de prueba: `scratchpad/demo-repo` (efímero), con `fake-test.mjs`
- `test_one` que no selecciona ningún test sale ≠ 0: con `expect_fail` pasaría en falso. Bugfix usa `name: Repro` (Maven `-Dtest=Repro*`) y el reproducer nombra el test para que el comando lo seleccione
