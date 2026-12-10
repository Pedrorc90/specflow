# Esquemas de artefactos (forma orientativa; implementar en zod/JSON Schema)

Todos los artefactos llevan `{ "schema": "<id>@<version>", ... }`.

## capture
```ts
{ goal: string; users: string[]; constraints: string[]; outOfScope: string[];
  answers: { question: string; answer: string }[];
  gaps: string[];            // huecos detectados
  clarity: number }          // 0..1
```

## requirements
```ts
{ items: {
    id: "R1"; title: string;
    story: string;                                // "Como X quiero Y para Z"
    criteria: { when: string; then: string }[];   // EARS: CUANDO… EL SISTEMA…
    priority: "must" | "should" | "could";
    status: "draft" | "approved" | "needs_input";
    question?: string;                            // si el agente ve ambigüedad
    sourceCapture: string[];                      // trazabilidad con capture
  }[];
  conflicts: { contextFile: string; requirement: string; description: string }[] }
```

## design
```ts
{ summary: string;
  decisions: { title: string; rationale: string }[];
  components: { id: string; name: string; kind: "ui"|"service"|"middleware"|"store"|"external"|string;
                isNew: boolean; files: string[]; requirements: string[] }[];
  links: { from: string; to: string; label?: string }[];
  flows: { id: string; name: string; participants: string[];
           steps: { from: string; to: string; message: string; requirements?: string[] }[] }[];
  entities: { name: string; fields: { name: string; type: string }[];
              relations: { to: string; kind: "1-1"|"1-n"|"n-n" }[] }[];
  states: { name: string; states: string[]; transitions: { from: string; to: string; on: string }[] }[];
  impact: { newFiles: number; modifiedFiles: number; newDependencies: string[] };
  risks: string[] }
```
El `DiagramSuggester` decide los diagramas a partir de qué arrays tienen datos (ver ARCHITECTURE.md).

## tasks
```ts
{ items: { id: number; title: string; requirements: string[]; components: string[];
           dependsOn: number[]; acceptance: string[]; tests?: string[] }[] }
```

## implementation
```ts
{ tasks: { id: number; status: "pending"|"running"|"review"|"done"|"discarded";
           files: { path: string; added: number; removed: number }[];
           acceptanceMet: number; acceptanceTotal: number;
           tests: { passed: number; failed: number };
           deviations: { component?: string; file: string; line?: number; description: string; reason: string }[] }[] }
```

## digest
```ts
{ oneLiner: string;
  stats: { tasks: string; requirements: string; added: number; removed: number; files: number; tests: number };
  deviations: { description: string; reason: string; designUpdated: boolean }[];
  reviewerNotes: string[]; risks: string[];
  debt: { title: string; outOfScope?: boolean }[];
  learnings: { text: string; targetContextFile: string }[];
  traceability: { requirement: string; files: string[] }[] }
```

## diagnosis (bugfix)
```ts
{ hypotheses: { text: string; confidence: number; evidence: string[] }[];
  rootCause: string; confidence: number; affected: string[] }
```
