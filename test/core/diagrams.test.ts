import { describe, expect, it } from 'vitest';
import { SAMPLE_ARTIFACTS } from '../../src/core/agent/fixtures.js';
import type { Task } from '../../src/core/spec/coverage.js';
import { componentStatus, mermaidText, suggestDiagrams, toMermaid, type DesignArtifact } from '../../src/core/spec/diagrams.js';

const sample = SAMPLE_ARTIFACTS.design as unknown as DesignArtifact;
const empty: DesignArtifact = {
  summary: '', decisions: [], components: [], links: [], flows: [], entities: [], states: [],
  impact: { newFiles: 0, modifiedFiles: 0, newDependencies: [] }, risks: [],
};
const comp = (id: string, isNew = false) => ({ id, name: id, kind: 'module', isNew, files: [], requirements: [] });

describe('suggestDiagrams', () => {
  it('offers nothing for a design without structure', () => {
    expect(suggestDiagrams(empty)).toEqual([]);
  });

  it('offers one diagram per kind of data present', () => {
    const d: DesignArtifact = {
      ...empty,
      components: [comp('a', true), comp('b')],
      flows: [
        { id: 'login', name: 'Login', participants: ['a', 'b'], steps: [{ from: 'a', to: 'b', message: 'hi' }] },
        { id: 'solo', name: 'Solo', participants: ['a'], steps: [{ from: 'a', to: 'a', message: 'x' }] },
      ],
      entities: [{ name: 'User', fields: [], relations: [] }],
      states: [{ name: 'Session', states: ['active', 'expired'], transitions: [] }],
    };
    expect(suggestDiagrams(d).map((s) => s.id)).toEqual(['components', 'flow:login', 'er', 'state:Session']);
    expect(suggestDiagrams(d)[0]!.reason).toBe('2 módulos, 1 nuevos');
  });

  it('works on the bundled sample design', () => {
    for (const s of suggestDiagrams(sample)) expect(() => toMermaid(sample, s.id)).not.toThrow();
  });
});

describe('mermaidText', () => {
  it('neutralises characters that end or break Mermaid statements', () => {
    const out = mermaidText('say "hi"; [x] {y} a|b <z> #1\n next');
    expect(out.replace(/#\w+;/g, '')).not.toMatch(/["[\]{}|<>;#\n]/);
    expect(out).toContain('#quot;hi#quot;');
  });
});

describe('toMermaid', () => {
  it('builds a flowchart with safe ids, status classes and clickable nodes', () => {
    const d: DesignArtifact = {
      ...empty,
      components: [comp('auth-service'), { ...comp('Login "page"', true), requirements: ['R1'] }],
      links: [{ from: 'Login "page"', to: 'auth-service', label: 'POST /login' }, { from: 'ghost', to: 'auth-service' }],
    };
    const { code, nodes } = toMermaid(d, 'components', { 'auth-service': 'done' });
    expect(code).toContain('c_auth_service["auth-service (module)"]:::done');
    expect(code).toContain('c_Login_page["Login #quot;page#quot; (module) · R1"]:::new');
    expect(code).toContain('c_Login_page -->|"POST /login"| c_auth_service');
    expect(code).not.toContain('ghost');
    expect(nodes).toEqual({ c_auth_service: 'auth-service', c_Login_page: 'Login "page"' });
  });

  it('builds sequence, ER and state diagrams', () => {
    const d: DesignArtifact = {
      ...empty,
      components: [{ ...comp('web'), name: 'Navegador' }, comp('api')],
      flows: [{ id: 'f', name: 'F', participants: ['web', 'api'], steps: [{ from: 'web', to: 'api', message: 'GET /app; ok', requirements: ['R2'] }] }],
      entities: [
        { name: 'User', fields: [{ name: 'email', type: 'string' }], relations: [{ to: 'Session', kind: '1-n' }, { to: 'Nope', kind: '1-1' }] },
        { name: 'Session', fields: [{ name: 'expires at', type: 'Date' }], relations: [] },
      ],
      states: [{ name: 'S', states: ['active', 'expired'], transitions: [{ from: 'active', to: 'expired', on: '24 h' }] }],
    };
    expect(toMermaid(d, 'flow:f').code).toBe(
      ['sequenceDiagram', '  autonumber', '  participant p_web as Navegador', '  participant p_api as api', '  p_web->>p_api: GET /app#59; ok · R2'].join('\n'),
    );
    const er = toMermaid(d, 'er').code;
    expect(er).toContain('    Date expires_at');
    expect(er).toContain('E_User ||--o{ E_Session : "1-n"');
    expect(er).not.toContain('Nope');
    expect(toMermaid(d, 'state:S').code).toContain('[*] --> s_active');
    expect(() => toMermaid(d, 'flow:missing')).toThrow(/Unknown diagram/);
  });
});

describe('componentStatus', () => {
  it('derives node status from tasks and implementation', () => {
    const d: DesignArtifact = { ...empty, components: [comp('a'), comp('b'), comp('c', true), comp('d')] };
    const t = (id: number, components: string[]): Task => ({ id, title: '', requirements: [], components, dependsOn: [], acceptance: [] });
    const status = componentStatus(d, [t(1, ['a']), t(2, ['b']), t(3, ['b'])], [
      { id: 1, status: 'done' },
      { id: 2, status: 'done' },
    ]);
    expect(status).toEqual({ a: 'done', b: 'running', c: 'new', d: 'pending' });
  });
});
