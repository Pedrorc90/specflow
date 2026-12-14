import { describe, expect, it } from 'vitest';
import { SAMPLE_ARTIFACTS } from '../../src/core/agent/fixtures.js';
import type { Requirement, Task } from '../../src/core/spec/coverage.js';
import type { DesignArtifact } from '../../src/core/spec/diagrams.js';
import { designWithDeviations, digestStats, prMarkdown, type DigestArtifact, type ImplementationArtifact } from '../../src/core/spec/digest.js';

const plan = (SAMPLE_ARTIFACTS.tasks as { items: Task[] }).items; // 1 → R1, 2 → R2
const reqs = (SAMPLE_ARTIFACTS.requirements as unknown as { items: Requirement[] }).items;
const t = (id: number, status: string, files: [string, number, number][] = [], passed = 0) => ({
  id, status, files: files.map(([path, added, removed]) => ({ path, added, removed })), tests: { passed, failed: 0 }, deviations: [],
});

describe('digestStats', () => {
  it('counts done tasks, covered requirements, lines, unique files and tests', () => {
    // Tests are cumulative per task report (suite after the change): the last done task wins, not the sum.
    const impl: ImplementationArtifact = { tasks: [t(1, 'done', [['a.ts', 10, 1], ['b.ts', 2, 0]], 3), t(2, 'done', [['a.ts', 5, 2]], 5)] };
    expect(digestStats(plan, impl, reqs)).toEqual({ tasks: '2/2', requirements: '2/2', added: 17, removed: 3, files: 2, tests: 5 });
  });

  it('shows «—» when the workflow has nothing to cover, and leaves it out of the PR text', () => {
    const impl: ImplementationArtifact = { tasks: [t(1, 'done', [['a.ts', 1, 0]], 1)] };
    const stats = digestStats([], impl, undefined);
    expect(stats.requirements).toBe('—');
    expect(prMarkdown('Arreglar CSV', { ...(SAMPLE_ARTIFACTS.digest as unknown as DigestArtifact), stats })).not.toContain('requisitos');
  });

  it('leaves discarded tasks out and prefers the branch numstat', () => {
    const impl: ImplementationArtifact = { tasks: [t(1, 'done', [['a.ts', 10, 1]]), t(2, 'discarded')] };
    expect(digestStats(plan, impl, reqs, [{ path: 'a.ts', added: 9, removed: 1 }])).toMatchObject({ tasks: '1/1', requirements: '1/2', added: 9, files: 1 });
  });
});

describe('designWithDeviations', () => {
  const design = SAMPLE_ARTIFACTS.design as unknown as DesignArtifact;
  const dev = { description: 'Sesión en Redis', reason: 'escala horizontal' };

  it('appends each deviation once as a decision', () => {
    const updated = designWithDeviations(design, [dev])!;
    expect(updated.decisions.at(-1)).toEqual({ title: 'Desvío en implementación: Sesión en Redis', rationale: 'escala horizontal' });
    expect(updated.decisions).toHaveLength(design.decisions.length + 1);
    expect(designWithDeviations(updated, [dev])).toBeUndefined();
  });
});

describe('prMarkdown', () => {
  it('renders the digest as a PR body, skipping empty sections', () => {
    const d = { ...(SAMPLE_ARTIFACTS.digest as unknown as DigestArtifact), reviewerNotes: ['Empieza por auth.ts'], risks: [] };
    const md = prMarkdown('Login con Google', d, 'telar/x');
    expect(md).toMatch(/^# Login con Google\n/);
    expect(md).toContain('## Para quien lo revise\n\n- Empieza por auth.ts');
    expect(md).toContain('- [ ] Refresh tokens (fuera de alcance)');
    expect(md).not.toContain('## Riesgos');
    expect(md).toContain('`telar/x`');
  });
});
