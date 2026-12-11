import { resolve } from 'node:path';
import { runTests } from '@vscode/test-electron';

const root = resolve(import.meta.dirname, '../..');

try {
  await runTests({
    extensionDevelopmentPath: root,
    extensionTestsPath: resolve(root, 'dist/test/smoke-suite.cjs'),
    launchArgs: [resolve(root, 'test/smoke/workspace'), '--disable-extensions'],
  });
} catch (err) {
  console.error('Smoke test failed:', err);
  process.exit(1);
}
