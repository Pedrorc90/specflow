import { describe, expect, it } from 'vitest';
import { SAMPLE_ARTIFACTS } from '../../src/core/agent/fixtures.js';
import {
  captureCoverage,
  requirementCoverage,
  taskLayers,
  type CaptureArtifact,
  type Requirement,
  type Task,
} from '../../src/core/spec/coverage.js';

const capture = SAMPLE_ARTIFACTS.capture as unknown as CaptureArtifact;
const reqs = (SAMPLE_ARTIFACTS.requirements as unknown as { items: Requirement[] }).items;
const task = (id: number, dependsOn: number[] = [], requirements: string[] = []): Task => ({
  id, title: `T${id}`, requirements, components: [], dependsOn, acceptance: [],
});

describe('captureCoverage', () => {
  it('maps each capture point to the requirements that cite it', () => {
    const rows = captureCoverage(capture, reqs);
    expect(rows.map((r) => [r.ref, r.requirements])).toEqual([
      ['goal', ['R1']],
      ['users[0]', []],
      ['constraints[0]', ['R2']],
      ['answers[0]', []],
    ]);
  });

  it('treats a citation without index as citing the whole field', () => {
    const r = { ...reqs[0]!, id: 'R9', sourceCapture: ['users'] };
    expect(captureCoverage(capture, [r]).find((x) => x.ref === 'users[0]')!.requirements).toEqual(['R9']);
  });
});

describe('requirementCoverage', () => {
  it('lists the tasks per requirement and flags uncovered ones', () => {
    const rows = requirementCoverage(reqs, [task(1, [], ['R1']), task(2, [1], ['R1'])]);
    expect(rows).toEqual([
      { id: 'R1', title: reqs[0]!.title, tasks: [1, 2] },
      { id: 'R2', title: reqs[1]!.title, tasks: [] },
    ]);
  });
});

describe('taskLayers', () => {
  it('orders tasks by dependency layers', () => {
    const { layers, blocked } = taskLayers([task(3, [1, 2]), task(1), task(2, [1]), task(4)]);
    expect(layers.map((l) => l.map((t) => t.id))).toEqual([[1, 4], [2], [3]]);
    expect(blocked).toEqual([]);
  });

  it('puts cycles and unknown dependencies in blocked', () => {
    const { layers, blocked } = taskLayers([task(1), task(2, [3]), task(3, [2]), task(4, [99])]);
    expect(layers.map((l) => l.map((t) => t.id))).toEqual([[1]]);
    expect(blocked.map((t) => t.id)).toEqual([2, 3, 4]);
  });
});
