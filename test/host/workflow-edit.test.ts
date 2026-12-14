import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { loadWorkflow } from '../../src/core/index.js';
import { editFlow, editPhase } from '../../src/host/workflow-edit.js';
import { phaseBlocks } from '../../src/host/phase-blocks.js';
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

describe('editFlow', () => {
  const yaml = bundled('bugfix');
  // Ids as written: a moved phase can leave the workflow invalid, and that is the validation's job.
  const ids = (text: string) => (parse(text) as { phases: { id: string }[] }).phases.map((p) => p.id);
  const block = (key: string) => {
    const all = phaseBlocks(['bugfix', 'feature', 'refactor'].map((id) => {
      const r = loadWorkflow(bundled(id));
      if (!r.ok) throw new Error(id);
      return r.workflow;
    }));
    return all.find((b) => b.key === key)!.phase;
  };

  it('moves a phase with the comments right above it and back again to the same text', () => {
    const commented = yaml.replace('  - id: fix\n', '  # the fix itself\n  - id: fix\n');
    const down = editFlow(commented, { type: 'move', phaseId: 'fix', by: 1 }).yaml;
    expect(ids(down)).toEqual(['reproduce', 'diagnosis', 'digest', 'fix']);
    expect(down).toContain('  # the fix itself\n  - id: fix\n');
    expect(editFlow(down, { type: 'move', phaseId: 'fix', by: -1 }).yaml).toBe(commented);
    expect(editFlow(yaml, { type: 'move', phaseId: 'reproduce', by: -1 }).yaml).toBe(yaml);
  });

  it('removes a phase, leaving the references to it for the validation to report', () => {
    const out = editFlow(yaml, { type: 'remove', phaseId: 'diagnosis' }).yaml;
    expect(loadWorkflow(out).ok).toBe(false); // fix reads diagnosis and goes back to it
    expect(out).not.toContain('id: diagnosis');
    expect(out.endsWith('\n')).toBe(true);
    expect(() => editFlow(editFlow(editFlow(editFlow(yaml, { type: 'remove', phaseId: 'reproduce' }).yaml, { type: 'remove', phaseId: 'diagnosis' }).yaml, { type: 'remove', phaseId: 'fix' }).yaml, { type: 'remove', phaseId: 'digest' })).toThrow('al menos una fase');
  });

  it('adds a copy of a block after a phase, with an id and artifact of its own', () => {
    const { yaml: out, phaseId } = editFlow(yaml, { type: 'add', block: 'bugfix/diagnosis', after: 'diagnosis' }, block('bugfix/diagnosis'));
    expect(phaseId).toBe('diagnosis-2');
    expect(ids(out)).toEqual(['reproduce', 'diagnosis', 'diagnosis-2', 'fix', 'digest']);
    const r = loadWorkflow(out);
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    const copy = r.workflow.phases[2]!;
    expect(copy).toMatchObject({ name: 'Diagnóstico', output: { artifact: 'diagnosis-2', schema: 'diagnosis' }, gate: { type: 'human', auto_if: 'confidence >= 0.9' } });
    expect(out.startsWith(yaml.slice(0, yaml.indexOf('  - id: fix')))).toBe(true);
  });

  it('adds at the end without the next or goto of its original workflow', () => {
    const { yaml: out, phaseId } = editFlow(yaml, { type: 'add', block: 'bugfix/fix' }, block('bugfix/fix'));
    expect(phaseId).toBe('fix-2');
    const r = loadWorkflow(out);
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    expect(r.workflow.phases.at(-1)).toMatchObject({ id: 'fix-2', on_fail: { retry: 3 } });
    expect(r.workflow.phases.at(-1)!.on_fail?.goto).toBeUndefined();
  });

  it('lists blocks in the order of the palette', () => {
    const kinds = phaseBlocks([loadWorkflow(bundled('feature'))].flatMap((r) => (r.ok ? [r.workflow] : []))).map((b) => b.kind);
    expect(kinds).toEqual([...kinds].sort((a, b) => ['interview', 'generate', 'plan', 'implement', 'command', 'review', 'digest'].indexOf(a) - ['interview', 'generate', 'plan', 'implement', 'command', 'review', 'digest'].indexOf(b)));
    expect(kinds[0]).toBe('interview');
  });
});
