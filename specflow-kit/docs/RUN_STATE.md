# Estado en disco

```
.specflow/
  context/                 # contexto del proyecto (antes "steering")
    product.md
    tech.md
    structure.md
  workflows/               # workflows del proyecto (sobrescriben/añaden a los incluidos)
    feature.yaml
  prompts/                 # un prompt por agent.role
    interviewer.md
    architect.md
  hooks/
    tests-on-save.yaml
  runs/
    2026-12-10-login-oauth/
      state.json
      events.ndjson        # traza append-only: pasos del agente, tool calls, tokens, gates
      artifacts/
        capture.json  capture.md
        requirements.json  requirements.md  requirements.v1.json
        design.json  design.md
        tasks.json  tasks.md
        implementation.json
        digest.json  digest.md
  worktrees/               # git worktrees por run (en .gitignore)
```

## state.json

```json
{
  "runId": "2026-12-10-login-oauth",
  "workflow": { "id": "feature", "version": 1 },
  "title": "login-oauth",
  "createdAt": "2026-12-10T21:00:00Z",
  "status": "running",                       // running | awaiting_gate | paused | done | failed | cancelled
  "currentPhase": "implement",
  "phases": {
    "capture":      { "status": "passed", "attempts": 1, "artifact": "capture",      "gate": { "result": "pass", "by": "human", "at": "..." } },
    "requirements": { "status": "passed", "attempts": 2, "artifact": "requirements", "gate": { "result": "pass", "by": "human" } },
    "design":       { "status": "passed", "attempts": 1, "artifact": "design" },
    "tasks":        { "status": "passed", "attempts": 1, "artifact": "tasks" },
    "implement":    { "status": "awaiting_gate", "attempts": 1, "artifact": "implementation",
                      "pendingGate": { "type": "human", "subject": "task:4", "reason": "1 desvío del diseño" } },
    "digest":       { "status": "pending" }
  },
  "worktree": { "path": ".specflow/worktrees/2026-12-10-login-oauth", "branch": "specflow/2026-12-10-login-oauth" },
  "usage": { "tokensIn": 120000, "tokensOut": 64000, "costEur": 4.10, "budgetEur": 10 }
}
```

Reglas: escribir `state.json` de forma atómica (fichero temporal + rename) tras cada transición; `events.ndjson` solo se añade. Reanudar = leer `state.json` y continuar desde `currentPhase`.
