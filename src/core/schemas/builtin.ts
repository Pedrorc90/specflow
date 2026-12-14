/**
 * Built-in artifact JSON Schemas (see telar-kit/docs/ARTIFACT_SCHEMAS.md).
 * Projects can add or override schemas with `.telar/schemas/<id>.schema.json`.
 */
type S = Record<string, unknown>;

const str = { type: 'string' } as const;
const strArr = { type: 'array', items: str } as const;
const int = { type: 'integer' } as const;
const unit = { type: 'number', minimum: 0, maximum: 1 } as const;
const bool = { type: 'boolean' } as const;

function obj(properties: S, required: string[] = Object.keys(properties)): S {
  return { type: 'object', properties, required, additionalProperties: false };
}
const arr = (items: S) => ({ type: 'array', items });

function artifact(id: string, properties: S, required?: string[]): S {
  return {
    $id: id,
    ...obj({ schema: { type: 'string', pattern: `^${id}@\\d+$` }, ...properties }, ['schema', ...(required ?? Object.keys(properties))]),
  };
}

const fromTo = { from: str, to: str };

export const BUILTIN_SCHEMAS: Record<string, S> = {
  capture: artifact('capture', {
    goal: str,
    users: strArr,
    constraints: strArr,
    outOfScope: strArr,
    answers: arr(obj({ question: str, answer: str })),
    gaps: strArr,
    clarity: unit,
  }),

  requirements: artifact('requirements', {
    items: arr(
      obj(
        {
          id: { type: 'string', pattern: '^R\\d+$' },
          title: str,
          story: str,
          criteria: arr(obj({ when: str, then: str })),
          priority: { enum: ['must', 'should', 'could'] },
          status: { enum: ['draft', 'approved', 'needs_input'] },
          question: str,
          sourceCapture: strArr,
        },
        ['id', 'title', 'story', 'criteria', 'priority', 'status', 'sourceCapture'],
      ),
    ),
    conflicts: arr(obj({ contextFile: str, requirement: str, description: str })),
  }),

  design: artifact('design', {
    summary: str,
    decisions: arr(obj({ title: str, rationale: str })),
    components: arr(obj({ id: str, name: str, kind: str, isNew: bool, files: strArr, requirements: strArr })),
    links: arr(obj({ ...fromTo, label: str }, ['from', 'to'])),
    flows: arr(
      obj({
        id: str,
        name: str,
        participants: strArr,
        steps: arr(obj({ ...fromTo, message: str, requirements: strArr }, ['from', 'to', 'message'])),
      }),
    ),
    entities: arr(
      obj({
        name: str,
        fields: arr(obj({ name: str, type: str })),
        relations: arr(obj({ to: str, kind: { enum: ['1-1', '1-n', 'n-n'] } })),
      }),
    ),
    states: arr(obj({ name: str, states: strArr, transitions: arr(obj({ ...fromTo, on: str })) })),
    impact: obj({ newFiles: int, modifiedFiles: int, newDependencies: strArr }),
    risks: strArr,
  }),

  tasks: artifact('tasks', {
    items: arr(
      obj(
        { id: int, title: str, requirements: strArr, components: strArr, dependsOn: arr(int), acceptance: strArr, tests: strArr },
        ['id', 'title', 'requirements', 'components', 'dependsOn', 'acceptance'],
      ),
    ),
  }),

  implementation: artifact('implementation', {
    tasks: arr(
      obj({
        id: int,
        status: { enum: ['pending', 'running', 'review', 'done', 'discarded'] },
        files: arr(obj({ path: str, added: int, removed: int })),
        acceptanceMet: int,
        acceptanceTotal: int,
        tests: obj({ passed: int, failed: int }),
        deviations: arr(
          obj({ component: str, file: str, line: int, description: str, reason: str }, ['file', 'description', 'reason']),
        ),
      }),
    ),
  }),

  // What the implementer reports for ONE task; the engine composes `implementation` from these + git.
  'task-report': artifact(
    'task-report',
    {
      status: { enum: ['done', 'blocked'] },
      summary: str,
      acceptanceMet: int,
      acceptanceTotal: int,
      tests: obj({ passed: int, failed: int }),
      deviations: arr(
        obj({ component: str, file: str, line: int, description: str, reason: str }, ['file', 'description', 'reason']),
      ),
      notes: strArr,
    },
    ['status', 'summary', 'acceptanceMet', 'acceptanceTotal', 'tests', 'deviations'],
  ),

  digest: artifact('digest', {
    oneLiner: str,
    stats: obj({ tasks: str, requirements: str, added: int, removed: int, files: int, tests: int }),
    deviations: arr(obj({ description: str, reason: str, designUpdated: bool })),
    reviewerNotes: strArr,
    risks: strArr,
    debt: arr(obj({ title: str, outOfScope: bool }, ['title'])),
    learnings: arr(obj({ text: str, targetContextFile: str })),
    traceability: arr(obj({ requirement: str, files: strArr })),
  }),

  // Output of an agent-review gate (`<phase>.review`).
  review: artifact('review', {
    verdict: { enum: ['pass', 'fail', 'unsure'] },
    score: unit,
    findings: arr(obj({ severity: { enum: ['high', 'medium', 'low'] }, description: str, ref: str }, ['severity', 'description'])),
    summary: str,
  }),

  diagnosis: artifact('diagnosis', {
    hypotheses: arr(obj({ text: str, confidence: unit, evidence: strArr })),
    rootCause: str,
    confidence: unit,
    affected: strArr,
  }),

  // Not defined in ARTIFACT_SCHEMAS.md; minimal shape for the bugfix "reproduce" phase.
  repro: artifact(
    'repro',
    {
      summary: str,
      steps: strArr,
      expected: str,
      actual: str,
      testFile: str,
      testCommand: str,
    },
    ['summary', 'steps', 'expected', 'actual', 'testFile'],
  ),

  // Refactor workflow: what to restructure and which observable behaviour must survive it.
  'refactor-analysis': artifact('refactor-analysis', {
    target: str,
    files: strArr,
    goal: str,
    problems: arr(
      obj({
        id: { type: 'string', pattern: '^P\\d+$' },
        title: str,
        description: str,
        files: strArr,
        severity: { enum: ['high', 'medium', 'low'] },
      }),
    ),
    behaviourToPreserve: strArr,
    currentCoverage: str,
    risks: strArr,
    outOfScope: strArr,
  }),

  // Characterization tests written before the refactor; `covers` cites entries of behaviourToPreserve.
  'safety-net': artifact('safety-net', {
    summary: str,
    tests: arr(obj({ file: str, covers: strArr })),
    uncovered: strArr,
    testCommand: str,
    passed: int,
    failed: int,
  }),
};

