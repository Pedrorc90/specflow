import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadWorkflow } from '../../src/core/workflow/loader.js';

const read = (name: string) => readFileSync(new URL(`../../workflows/${name}`, import.meta.url), 'utf8');

describe('loadWorkflow', () => {
  it.each(['feature.yaml', 'bugfix.yaml', 'refactor.yaml'])('loads bundled %s', (file) => {
    const r = loadWorkflow(read(file));
    expect(r.ok, JSON.stringify(!r.ok && r.errors)).toBe(true);
  });

  it('reports broken references with readable paths', () => {
    const yaml = read('feature.yaml').replace('on_fail: { retry: 3, goto: design }', 'on_fail: { retry: 3, goto: dsign }')
      .replace('inputs: [requirements, design]', 'inputs: [requirements, desing]');
    const r = loadWorkflow(yaml);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual(expect.arrayContaining([
      { path: 'phases[3].inputs', message: expect.stringContaining('"desing"') },
      { path: 'phases[4].on_fail.goto', message: 'phase "dsign" does not exist' },
    ]));
  });

  it('reports schema errors with field paths', () => {
    const r = loadWorkflow('id: Bad Id\nversion: 1\nname: x\nphases:\n  - id: a\n    name: A\n    kind: magic\n');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const paths = r.errors.map((e) => e.path);
    expect(paths).toEqual(expect.arrayContaining(['id', 'phases[0].kind', 'phases[0].agent', 'phases[0].output']));
  });

  it('reports YAML syntax errors and invalid auto_if', () => {
    expect(loadWorkflow('id: [unclosed').ok).toBe(false);
    const r = loadWorkflow(read('feature.yaml').replace('clarity >= 0.8', 'clarity >='));
    expect(!r.ok && r.errors[0]?.path).toBe('phases[0].gate.auto_if');
  });

  it('warns (not fails) on unknown views', () => {
    const r = loadWorkflow(read('bugfix.yaml'), { knownViews: new Set(['generic', 'diff-review', 'agent-activity', 'digest', 'diagrams']) });
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual([{ path: 'phases[1].views', message: 'unknown view "hypotheses", "generic" will be used' }]);
  });
});
