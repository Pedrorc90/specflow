import { context } from 'esbuild';

const watch = process.argv.includes('--watch');
const ctx = await context({
  entryPoints: ['src/extension/extension.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: 'dist/extension.cjs',
  external: ['vscode'],
  sourcemap: true,
  logLevel: 'info',
});
if (watch) await ctx.watch();
else {
  await ctx.rebuild();
  await ctx.dispose();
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
    external: ['vscode'],
    logLevel: 'info',
  });
}
