import { context } from 'esbuild';

const watch = process.argv.includes('--watch');
const node = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  sourcemap: true,
  logLevel: 'info',
  // Optional native speed-ups of `ws`; it works without them.
  external: ['bufferutil', 'utf-8-validate'],
};
const contexts = await Promise.all([
  context({ ...node, entryPoints: ['src/extension/extension.ts'], outfile: 'dist/extension.cjs', external: [...node.external, 'vscode'] }),
  context({ ...node, entryPoints: ['src/cli/bin.ts'], outfile: 'dist/telar.cjs', banner: { js: '#!/usr/bin/env node' } }),
]);
for (const ctx of contexts) {
  if (watch) await ctx.watch();
  else {
    await ctx.rebuild();
    await ctx.dispose();
  }
}

// Smoke suite, loaded by the VS Code test host (see test/smoke/runTest.ts).
if (process.argv.includes('--smoke')) {
  const { build } = await import('esbuild');
  await build({
    entryPoints: ['test/smoke/suite/index.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: 'dist/test/smoke-suite.cjs',
    external: [...node.external, 'vscode'],
    logLevel: 'info',
  });
}
