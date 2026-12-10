import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import { BUILTIN_SCHEMAS } from './builtin.js';

export type JsonSchema = Record<string, unknown>;

export type ValidationResult = { ok: true } | { ok: false; errors: string[] };

/** Resolves artifact schemas by id (built-in first, project overrides win) and validates artifacts. */
export class SchemaRegistry {
  private readonly ajv = new Ajv({ allErrors: true, strict: false });
  private readonly schemas = new Map<string, JsonSchema>();
  private readonly compiled = new Map<string, ValidateFunction>();

  constructor(extra: Record<string, JsonSchema> = {}) {
    for (const [id, schema] of Object.entries({ ...BUILTIN_SCHEMAS, ...extra })) this.schemas.set(id, schema);
  }

  has(id: string): boolean {
    return this.schemas.has(normalize(id));
  }

  get(id: string): JsonSchema {
    const schema = this.schemas.get(normalize(id));
    if (!schema) throw new Error(`Unknown artifact schema "${id}"`);
    return schema;
  }

  validate(id: string, data: unknown): ValidationResult {
    const key = normalize(id);
    let fn = this.compiled.get(key);
    if (!fn) {
      const { $id: _ignored, ...schema } = this.get(key);
      fn = this.ajv.compile(schema);
      this.compiled.set(key, fn);
    }
    return fn(data) ? { ok: true } : { ok: false, errors: (fn.errors ?? []).map(formatError) };
  }
}

/** Accepts "design", "design@1" or "design.schema.json". */
function normalize(id: string): string {
  return id.replace(/\.schema\.json$/, '').replace(/@\d+$/, '');
}

function formatError(e: ErrorObject): string {
  const at = e.instancePath || '(root)';
  if (e.keyword === 'additionalProperties') return `${at}: unexpected property "${String(e.params.additionalProperty)}"`;
  if (e.keyword === 'required') return `${at}: missing "${String(e.params.missingProperty)}"`;
  if (e.keyword === 'enum') return `${at}: must be one of ${JSON.stringify(e.params.allowedValues)}`;
  return `${at}: ${e.message ?? e.keyword}`;
}
