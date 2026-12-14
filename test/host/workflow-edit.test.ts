import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadWorkflow } from '../../src/core/index.js';
import { editPhase } from '../../src/host/workflow-edit.js';
import { ASSETS } from '../helpers.js';

const bundled = (id: string) => readFileSync(join(ASSETS, 'workflows', `${id}.yaml`), 'utf8');
const phase = (yaml: string, id: string) => {
  const r = loadWorkflow(yaml);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.workflow.phases.find((p) => p.id === id)!;
};
/** Lines of `after` that are not in `before`, in order. */
const changed = (before: string, after: string) => {
  const old = before.split('\n');
  return after.split('\n').filter((l, i) => l !== old[i]);
};

describe('editPhase', () => {
  const yaml = bundled('bugfix');

  it('changes only the lines of the edited values', () => {
    const out = editPhase(yaml, 'diagnosis', { name: 'Diagnóstico rápido', model: 'claude-haiku', tools: ['fs.read', 'search'] });
    expect(changed(yaml, out)).toEqual(['    name: Diagnóstico rápido', '    agent: { role: debugger, model: claude-haiku }', '    tools: [fs.read, search]']);
    expect(phase(out, 'diagnosis')).toMatchObject({ name: 'Diagnóstico rápido', agent: { model: 'claude-haiku' }, tools: ['fs.read', 'search'] });
    expect(out.split('\n')).toHaveLength(yaml.split('\n').length);
  });

  it('rewrites the gate in the same inline style, quoting commands and expressions', () => {
    const out = editPhase(yaml, 'reproduce', { gate: { type: 'command', command: 'npm test -- --run repro', expect_fail: false } });
    expect(changed(yaml, out)).toEqual(['    gate: { type: command, command: "npm test -- --run repro" }']);
    const human = editPhase(yaml, 'diagnosis', { gate: { type: 'human', auto_if: 'confidence >= 0.8' } });
    expect(phase(human, 'diagnosis').gate).toEqual({ type: 'human', auto_if: 'confidence >= 0.8' });
  });

  it('removes a key for an empty list or the default model, and adds a missing one at the end of the phase', () => {
    const noModel = editPhase(yaml, 'diagnosis', { model: '' });
    expect(phase(noModel, 'diagnosis').agent).toEqual({ role: 'debugger' });

    const noSkills = editPhase(yaml, 'diagnosis', { skills: [] });
    expect(noSkills.split('\n')).toHaveLength(yaml.split('\n').length - 1);
    expect(phase(noSkills, 'diagnosis').skills).toEqual([]);

    const withSkills = editPhase(noSkills, 'diagnosis', { skills: ['read-logs'] });
    expect(phase(withSkills, 'diagnosis').skills).toEqual(['read-logs']);
    expect(phase(withSkills, 'fix')).toEqual(phase(yaml, 'fix'));
  });

  it('keeps every bundled workflow loadable and the rest of its phases untouched', () => {
    for (const id of ['bugfix', 'feature', 'refactor']) {
      const source = bundled(id);
      const first = loadWorkflow(source);
      if (!first.ok) throw new Error(id);
      for (const p of first.workflow.phases) {
        const out = editPhase(source, p.id, { name: `${p.name} (2)`, views: ['generic'] });
        expect(phase(out, p.id)).toMatchObject({ name: `${p.name} (2)`, views: ['generic'] });
        const others = first.workflow.phases.filter((o) => o.id !== p.id);
        for (const o of others) expect(phase(out, o.id)).toEqual(o);
      }
    }
  });

  it('says which phase does not exist', () => {
    expect(() => editPhase(yaml, 'nope', { name: 'x' })).toThrow('No hay ninguna fase «nope»');
  });
});
