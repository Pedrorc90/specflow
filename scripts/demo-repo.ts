/**
 * Creates a throwaway repo and an isolated TELAR_HOME (runtime `fake`, own port), to try the server and
 * the CLI without touching the real ones:
 *   npm run demo:repo [-- <folder>]
 *   npm run demo:repo -- --java [<folder>]   (Maven repo + Bugfix run in process: see demo-java.ts)
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (process.argv.includes('--java')) {
  await import('./demo-java.js');
  process.exit(0);
}

const base = process.argv[2] ? resolve(process.argv[2]) : mkdtempSync(join(tmpdir(), 'telar-demo-'));
const repo = join(base, 'demo-repo');
const home = join(base, 'home');
mkdirSync(repo, { recursive: true });
mkdirSync(home, { recursive: true });

writeFileSync(join(home, 'config.json'), JSON.stringify({ runtime: 'fake', port: 7318, repos: [] }, null, 2) + '\n');
writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'demo-repo', version: '0.0.0', private: true, scripts: { test: 'node -e "process.exit(0)"' } }, null, 2) + '\n');
writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');

const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
git('init', '-q');
git('add', '-A');
git('-c', 'user.name=Telar', '-c', 'user.email=telar@localhost', 'commit', '-q', '-m', 'init');

const path = realpathSync.native(repo);
console.log(`Repo de prueba: ${path}

PowerShell, desde la carpeta de Telar:

  $env:TELAR_HOME = '${realpathSync.native(home)}'
  function telar { node dist/telar.cjs @args }

  telar serve --detach
  telar repos add '${path}'
  telar run feature --repo demo-repo --input slug=login --description 'Entrar con la cuenta de Google'
  telar runs
  telar approve <runId>      # repite hasta «terminado»
  telar stop`);
