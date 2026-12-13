import { spawn, spawnSync } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { launchServer } from '../client/launcher.js';
import { ServerNotRunning, TelarClient } from '../client/telar-client.js';
import { findServer, removeServerFile } from '../server/server-file.js';
import { startServer } from '../server/serve.js';
import type { RepoSummary, RunSummary } from '../shared/protocol.js';
import { gateText, reposTable, runsTable } from './format.js';

export interface CliContext {
  home: string;
  /** Folder with the files shipped with Telar. */
  assets: string;
  /** Path of this CLI's bundle, to relaunch it detached. */
  script: string;
  out(text: string): void;
  err(text: string): void;
  openBrowser(url: string): void;
}

const USAGE = `Uso: telar <comando>

  serve [--port N] [--detach]     Arranca el servidor
  stop [--force]                  Para el servidor (--force: aunque haya runs ejecutándose)
  repos [add <ruta> | remove <id>]
  run <workflow> --repo <ruta|id> [--input clave=valor …] --description "…"
  runs [--repo <ruta|id>] [--json]
  approve <runId> [--note "…"]
  request-changes <runId> --note "…"
  resume <runId>
  open [runId]                    Abre Telar en el navegador

Los comandos sobre un run admiten --repo si el mismo id existe en varios repos.
Con --start, cualquier comando arranca el servidor si hace falta.`;

/** The command line is wrong: show how to use it. */
class UsageError extends Error {}

const COMMON = { start: { type: 'boolean' }, repo: { type: 'string' } } as const;

/** Runs one command; returns the exit code (undefined while `serve` keeps running). */
export async function main(argv: string[], ctx: CliContext): Promise<number | undefined> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'serve':
        return await serve(rest, ctx);
      case 'stop':
        return await stop(rest, ctx);
      case 'repos':
        return await repos(rest, ctx);
      case 'run':
        return await run(rest, ctx);
      case 'runs':
        return await runs(rest, ctx);
      case 'approve':
      case 'request-changes':
        return await resolveGate(command, rest, ctx);
      case 'resume':
        return await resume(rest, ctx);
      case 'open':
        return await open(rest, ctx);
      case undefined:
      case 'help':
      case '--help':
      case '-h':
        ctx.out(USAGE);
        return command ? 0 : 2;
      default:
        throw new UsageError(`Comando desconocido: ${command}`);
    }
  } catch (e) {
    const error = e as Error & { code?: string };
    const usage = e instanceof UsageError || error.code?.startsWith('ERR_PARSE_ARGS');
    ctx.err(usage ? `${error.message}\n\n${USAGE}` : `✕ ${error.message}`);
    return usage ? 2 : 1;
  }
}

async function serve(argv: string[], ctx: CliContext): Promise<number | undefined> {
  const { values } = parse(argv, { port: { type: 'string' }, detach: { type: 'boolean' } }, 0);
  const port = values.port === undefined ? undefined : Number(values.port);
  if (port !== undefined && !(Number.isInteger(port) && port >= 0 && port <= 65535)) throw new UsageError(`Puerto no válido: ${values.port}`);

  if (values.detach) {
    const before = await TelarClient.connect(ctx.home).catch(() => undefined);
    before?.close();
    if (before) throw new Error(`Telar ya está en marcha en http://127.0.0.1:${before.server.port} (pid ${before.server.pid}).`);
    const info = await launchServer({ home: ctx.home, script: ctx.script, node: process.execPath, port });
    ctx.out(`✓ Telar en marcha en http://127.0.0.1:${info.port} (pid ${info.pid}). Para pararlo: telar stop`);
    return 0;
  }

  const server = await startServer({ home: ctx.home, assets: ctx.assets, port, console: true, onShutdown: () => exit() });
  // Leaves at once, with the agents: a graceful wait would let the engine see them die and pause their runs,
  // which would then not be resumed on the next start.
  const exit = () => {
    removeServerFile(ctx.home, server.info.token);
    if (server.queue.counts().executing) killOwnTree();
    process.exit(0);
  };
  process.on('SIGINT', exit);
  process.on('SIGTERM', exit);
  return undefined;
}

/** Synchronous on purpose: the event loop must not see the children exit. */
function killOwnTree(): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/T', '/F', '/PID', String(process.pid)], { windowsHide: true, stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-process.pid, 'SIGKILL');
  } catch {
    // not a process group leader: the terminal signals the whole group itself
  }
}

async function stop(argv: string[], ctx: CliContext): Promise<number> {
  const { values } = parse(argv, { force: { type: 'boolean' } }, 0);
  return withClient(ctx, false, async (client) => {
    await client.call('shutdown', { force: values.force });
    while (await findServer(ctx.home)) await new Promise((r) => setTimeout(r, 50)); // so `stop && serve` works
    ctx.out('✓ Telar parado.');
  });
}

async function repos(argv: string[], ctx: CliContext): Promise<number> {
  const { values, positionals } = parse(argv, { start: COMMON.start }, 2);
  const [action, target] = positionals;
  if (action && (!['add', 'remove'].includes(action) || !target)) throw new UsageError('Usa: telar repos [add <ruta> | remove <id>]');
  return withClient(ctx, values.start, async (client) => {
    if (action === 'add') {
      const repo = await client.call('addRepo', { path: resolve(target!) });
      ctx.out(`✓ ${repo.id}  ${repo.path}`);
    } else if (action === 'remove') {
      await client.call('removeRepo', { repoId: target! });
      ctx.out(`✓ «${target}» ya no está registrado (sus ficheros siguen en disco).`);
    } else ctx.out(reposTable(await client.call('listRepos')));
  });
}

async function run(argv: string[], ctx: CliContext): Promise<number> {
  const { values, positionals } = parse(argv, { ...COMMON, input: { type: 'string', multiple: true }, description: { type: 'string' } }, 1);
  const workflowId = positionals[0];
  if (!workflowId) throw new UsageError('Falta el workflow.');
  if (!values.repo) throw new UsageError('Falta --repo.');
  if (!values.description) throw new UsageError('Falta --description.');
  const input: Record<string, string> = {};
  for (const pair of values.input ?? []) {
    const eq = pair.indexOf('=');
    if (eq < 1) throw new UsageError(`--input espera clave=valor, no «${pair}»`);
    input[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return withClient(ctx, values.start, async (client) => {
    const repo = await findRepo(client, values.repo!);
    const runId = await client.call('newRun', { repoId: repo.id, workflowId, input, description: values.description! });
    ctx.out(`✓ Run creado: ${runId}`);
  });
}

async function runs(argv: string[], ctx: CliContext): Promise<number> {
  const { values } = parse(argv, { ...COMMON, json: { type: 'boolean' } }, 0);
  return withClient(ctx, values.start, async (client) => {
    const repoId = values.repo && (await findRepo(client, values.repo)).id;
    const list = await client.call('listRuns', { repoId });
    ctx.out(values.json ? JSON.stringify(list, null, 2) : runsTable(list));
  });
}

async function resolveGate(command: 'approve' | 'request-changes', argv: string[], ctx: CliContext): Promise<number> {
  const { values, positionals } = parse(argv, { ...COMMON, note: { type: 'string' } }, 1);
  if (!positionals[0]) throw new UsageError('Falta el id del run.');
  if (command === 'request-changes' && !values.note?.trim()) throw new UsageError('Falta --note: di qué debe cambiar.');
  return withClient(ctx, values.start, async (client) => {
    const found = await findRun(client, positionals[0]!, values.repo);
    const gate = gateText(found);
    await client.call('resolveGate', {
      repoId: found.repo.id,
      runId: found.runId,
      decision: command === 'approve' ? 'approve' : 'request_changes',
      note: values.note,
    });
    ctx.out(command === 'approve' ? `✓ Aprobado: ${gate}` : `✓ Cambios pedidos: ${gate}`);
  });
}

async function resume(argv: string[], ctx: CliContext): Promise<number> {
  const { values, positionals } = parse(argv, COMMON, 1);
  if (!positionals[0]) throw new UsageError('Falta el id del run.');
  return withClient(ctx, values.start, async (client) => {
    const found = await findRun(client, positionals[0]!, values.repo);
    await client.call('resumeRun', { repoId: found.repo.id, runId: found.runId });
    ctx.out(`✓ ${found.runId} en marcha.`);
  });
}

async function open(argv: string[], ctx: CliContext): Promise<number> {
  const { values, positionals } = parse(argv, COMMON, 1);
  return withClient(ctx, values.start, async (client) => {
    // The fragment never leaves the browser: it is not sent to the server nor logged.
    const fragment = new URLSearchParams({ token: client.server.token });
    if (positionals[0]) {
      const found = await findRun(client, positionals[0], values.repo);
      fragment.set('repo', found.repo.id);
      fragment.set('run', found.runId);
    }
    ctx.openBrowser(`http://127.0.0.1:${client.server.port}/#${fragment}`);
    ctx.out(`✓ Telar abierto en el navegador (http://127.0.0.1:${client.server.port}).`);
  });
}

async function withClient(ctx: CliContext, start: boolean | undefined, action: (client: TelarClient) => Promise<void>): Promise<number> {
  const client = await TelarClient.connect(ctx.home).catch(async (e: Error) => {
    if (!start || !(e instanceof ServerNotRunning)) throw e;
    await launchServer({ home: ctx.home, script: ctx.script, node: process.execPath });
    return TelarClient.connect(ctx.home);
  });
  try {
    await action(client);
    return 0;
  } finally {
    client.close();
  }
}

/** By id first, then by path (absolute or relative to the current folder). */
async function findRepo(client: TelarClient, ref: string): Promise<RepoSummary> {
  const list = await client.call('listRepos');
  const path = await realpath(resolve(ref)).catch(() => resolve(ref));
  const repo = list.find((r) => r.id === ref) ?? list.find((r) => relative(r.path, path) === '');
  if (!repo) throw new Error(`No hay ningún repo registrado para «${ref}». Regístralo con: telar repos add <ruta>`);
  return repo;
}

async function findRun(client: TelarClient, runId: string, repoRef?: string): Promise<RunSummary> {
  const repoId = repoRef && (await findRepo(client, repoRef)).id;
  const found = (await client.call('listRuns', { repoId })).filter((r) => r.runId === runId);
  if (!found.length) throw new Error(`No existe el run «${runId}». Míralos con: telar runs`);
  if (found.length > 1) throw new Error(`«${runId}» existe en varios repos (${found.map((r) => r.repo.id).join(', ')}): indica cuál con --repo.`);
  return found[0]!;
}

function parse<O extends NonNullable<ParseArgsConfig['options']>>(args: string[], options: O, maxPositionals: number) {
  const parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  if (parsed.positionals.length > maxPositionals) throw new UsageError(`Sobra «${parsed.positionals[maxPositionals]}».`);
  return parsed;
}

/** Without a shell, so the URL is never interpreted. */
export function openInBrowser(url: string): void {
  const [file, args] =
    process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(file as string, args as string[], { detached: true, stdio: 'ignore' }).on('error', () => undefined).unref();
}
