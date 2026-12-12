import { describe, expect, it } from 'vitest';
import { SAMPLE_ARTIFACTS } from '../../src/core/agent/fixtures.js';
import { BUILTIN_SCHEMAS } from '../../src/core/schemas/builtin.js';
import { SchemaRegistry } from '../../src/core/schemas/registry.js';

describe('SchemaRegistry', () => {
  const registry = new SchemaRegistry();

  it.each(Object.keys(BUILTIN_SCHEMAS))('sample %s artifact is valid', (id) => {
    expect(registry.validate(id, SAMPLE_ARTIFACTS[id])).toEqual({ ok: true });
  });

  it('rejects refactor problems with a requirement id', () => {
    const analysis = SAMPLE_ARTIFACTS['refactor-analysis'] as { problems: Record<string, unknown>[] };
    const bad = { ...analysis, problems: [{ ...analysis.problems[0], id: 'R1' }] };
    expect(registry.validate('refactor-analysis', bad).ok).toBe(false);
  });

  it('accepts id@version and file-name references', () => {
    expect(registry.has('design@1')).toBe(true);
    expect(registry.has('diagnosis.schema.json')).toBe(true);
  });

  it('returns readable errors', () => {
    const bad = { ...SAMPLE_ARTIFACTS.capture, clarity: 2, extra: 1 } as Record<string, unknown>;
    delete bad.goal;
    const r = registry.validate('capture', bad);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual(expect.arrayContaining([
      '(root): missing "goal"',
      '(root): unexpected property "extra"',
      '/clarity: must be <= 1',
    ]));
  });

  it('lets project schemas override built-ins', () => {
    const custom = new SchemaRegistry({ capture: { type: 'object', required: ['x'] } });
    expect(custom.validate('capture', SAMPLE_ARTIFACTS.capture).ok).toBe(false);
  });
});
