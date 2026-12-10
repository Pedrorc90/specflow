# Especificación de workflows (YAML)

Ubicación: `.specflow/workflows/<id>.yaml` (del proyecto) + workflows incluidos en la extensión.

## Esquema

```yaml
id: string                 # único, kebab-case
version: int
name: string
description: string
run_naming: string         # plantilla, p. ej. "{{input.slug}}"

defaults:
  model: string            # p. ej. claude-sonnet
  max_retries: int         # reintentos de validación de salida
  budget_eur: number       # presupuesto por run

phases:
  - id: string             # único en el workflow
    name: string           # lo que ve el usuario en el stepper
    kind: interview | generate | plan | implement | command | review | digest
    agent:
      role: string         # nombre del prompt en .specflow/prompts/<role>.md
      model: string        # opcional, sobrescribe defaults
    inputs: [string]       # artefactos previos (ids) y/o "context/*"
    skills: [string]       # skills disponibles para el agente
    tools: [string]        # herramientas MCP / built-in permitidas (mínimo privilegio)
    output:
      artifact: string     # id del artefacto, p. ej. requirements
      schema: string       # ruta o id de esquema (ver ARTIFACT_SCHEMAS.md)
      markdown: string     # plantilla para el .md legible
    views: [string]        # ids del ViewRegistry, en orden; "generic" como fallback
    gate:
      type: human | command | eval | agent-review | none
      command: string      # si type=command
      rubric: string       # si type=eval
      threshold: number    # si type=eval
      auto_if: string      # expresión sobre el artefacto, p. ej. "confidence >= 0.9"
    next: string           # id de fase; por defecto, la siguiente
    on_fail:
      retry: int
      goto: string         # fase a la que volver tras agotar reintentos
    options:               # específicos del kind
      parallel: int        # implement
      mode: review_each | autonomous
```

Reglas de validación: ids únicos; `next`/`goto` apuntan a fases existentes; todo `input` lo produce una fase anterior o es `context/*`; cada `view` existe en el registro (warning, no error, si no existe: se usa `generic`).

## Expresiones

`auto_if` y condiciones usan un evaluador mínimo y seguro (sin `eval`): comparaciones sobre campos del JSON del artefacto (`confidence >= 0.9`, `open_questions.length == 0`).

## Ejemplos

Ver `examples/workflows/feature.yaml` y `examples/workflows/bugfix.yaml`.
