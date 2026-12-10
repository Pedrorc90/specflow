# Arquitectura de Specflow

## Visión

Specflow es un **motor de workflows de IA** dentro de VS Code. "Feature (spec-driven)" es solo el primer workflow; el objetivo es una *AI factory* donde un equipo define, versiona y mejora sus propios workflows.

```
┌──────────────────────── VS Code ────────────────────────┐
│  extension/  (adaptadores)                              │
│   commands · tree/statusbar · webview host · fs/git     │
│        │                         ▲                      │
│        ▼                         │ postMessage (RPC)    │
│  core/ (sin dependencias de vscode)                     │
│   WorkflowRegistry → RunEngine → GateEvaluator          │
│        │               │                                │
│        ▼               ▼                                │
│   AgentRuntime     ArtifactStore (.specflow/runs/...)   │
│   (Claude SDK)     ContextProvider (.specflow/context)  │
│                                                         │
│  webview/ (React)                                       │
│   ViewRegistry: factory · stepper · requirements ·      │
│   diagrams · tasks · diff-review · digest · generic     │
└─────────────────────────────────────────────────────────┘
```

## Módulos del core

| Módulo | Responsabilidad |
|---|---|
| `WorkflowRegistry` | Carga `.specflow/workflows/*.yaml` + workflows incluidos; valida; versiona (`id@version`). |
| `RunEngine` | Máquina de estados por run: `pending → running → awaiting_gate → passed/failed → next`. Persiste tras cada transición. Reanudable. |
| `PhaseExecutor` | Construye el contexto de la fase (inputs + contexto de proyecto + prompt), llama al `AgentRuntime`, valida la salida contra su esquema, guarda `.md` + `.json`. Reintenta si la validación falla (máx. N). |
| `GateEvaluator` | Interfaz común `evaluate(run, phase) → pass | fail | ask`. Tipos: `human`, `command` (p. ej. tests), `eval` (rúbrica por LLM con umbral), `agent-review`, `none`. `auto_if` permite saltar una gate humana. |
| `AgentRuntime` | Interfaz: `run({ systemPrompt, messages, tools, skills, cwd, outputSchema, onEvent })`. Emite eventos (paso, tool call, tokens, petición de permiso). Implementaciones: `FakeRuntime` (tests), `ClaudeAgentRuntime`. |
| `ArtifactStore` | Lee/escribe artefactos de un run, mantiene versiones (`requirements.v2.json`) y diffs entre ellas. |
| `ContextProvider` | Ficheros de contexto del proyecto (`product.md`, `tech.md`, `structure.md`…) + mapa del repo; calcula tokens. |
| `HookBus` | Eventos (`file.saved`, `task.done`, `phase.approved`, `run.closed`, `tests.failed`) → acciones declarativas. |
| `Telemetry` | Coste, tokens, tiempo y resultado por fase → métricas de la Factory y evals. |

## Flujo de una fase

1. `RunEngine` marca la fase `running`.
2. `PhaseExecutor` resuelve `inputs` (artefactos previos + contexto), carga el prompt de la fase y lanza el agente.
3. La salida se valida contra `output.schema`. Si falla → reintento con el error como feedback.
4. Se guardan `<artifact>.json` y `<artifact>.md` (render del JSON con plantilla).
5. `GateEvaluator` decide. Si `ask` → estado `awaiting_gate`, aparece en la bandeja.
6. Transición según `next` / `on_fail`.

## Diagramas derivados del diseño

`design.json` contiene `components`, `flows`, `entities`, `states`. Un `DiagramSuggester` puro decide qué diagramas ofrecer:

- `components.length >= 2` → diagrama de componentes (flowchart).
- algún `flow` con ≥2 participantes → diagrama de secuencia por flow.
- `entities.length >= 1` → ER.
- algún `states` → diagrama de estados.

Cada diagrama se genera como Mermaid **desde el JSON** (no lo escribe el LLM), así siempre es coherente. Los nodos llevan `refs` a requisitos y ficheros para navegación y para colorear estado (hecho / en curso / pendiente / nuevo).

## Implementación (fase de código)

- Un `git worktree` por run en `.specflow/worktrees/<runId>` (rama `specflow/<runId>`).
- Las tareas forman un DAG (`dependsOn`); se ejecutan en paralelo hasta `maxParallel`.
- Por tarea: el agente implementa → se ejecutan los tests declarados → se comparan los cambios con `design.json` para marcar **desvíos** → gate de revisión (modo "revisar cada tarea") o automático (modo "autónomo").
- Permisos: instalar dependencias, comandos fuera de lista blanca o red → petición explícita al usuario.

## Seguridad y coste

- Herramientas mínimas por fase (declaradas en el YAML).
- Presupuesto por run y semanal; el motor pausa el run al superarlo.
- Modelo configurable por fase (barato para captura/digest, potente para diseño/implementación).

## Fuera del MVP (pero diseñar para ello)

Evals y A/B de versiones de workflow · checkpoints y rollback a cualquier fase · entrada desde Jira/GitHub y salida como PR · aprendizaje (desvíos repetidos → contexto/prompts) · modo equipo y gates en CI · trazas detalladas por paso.
