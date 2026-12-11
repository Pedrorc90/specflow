import { describe, expect, it } from 'vitest';
import { filesOutsideDesign } from '../../src/core/spec/deviations.js';

const design = {
  components: [
    { id: 'a', name: 'A', kind: 'service', isNew: true, files: ['src/auth/AuthService.ts', './src/middleware/'], requirements: [] },
    { id: 'b', name: 'B', kind: 'ui', isNew: false, files: ['src/ui'], requirements: [] },
  ],
};
const f = (...paths: string[]) => paths.map((path) => ({ path }));

describe('filesOutsideDesign', () => {
  it('flags files no component lists, by exact path or directory', () => {
    expect(
      filesOutsideDesign(f('src/auth/AuthService.ts', 'src/middleware/auth.ts', 'src/ui/Button.tsx', 'src/uikit/x.ts', 'src/db/session.ts'), design),
    ).toEqual(['src/uikit/x.ts', 'src/db/session.ts']);
  });

  it('ignores lockfiles and tests', () => {
    expect(filesOutsideDesign(f('package-lock.json', 'src/db/session.test.ts', 'src/__tests__/x.ts'), design)).toEqual([]);
  });
});
