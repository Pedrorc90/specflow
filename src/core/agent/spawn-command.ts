import { existsSync } from 'node:fs';
import { delimiter, extname, isAbsolute, join } from 'node:path';

export interface SpawnSpec {
  file: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
}

// Same rules as cross-spawn: cmd.exe metacharacters are caret-escaped; npm .cmd shims need it twice
// because the shim re-parses its %* arguments.
const META = /([()\][%!^"`<>&|;, *?])/g;

function escapeArgument(arg: string, doubleEscape: boolean): string {
  let s = arg.replace(/(?=(\\+?)?)\1"/g, '$1$1\\"').replace(/(?=(\\+?)?)\1$/, '$1$1');
  s = `"${s}"`.replace(META, '^$1');
  return doubleEscape ? s.replace(META, '^$1') : s;
}

/** Finds `command` on PATH honoring PATHEXT (Windows) so we know whether it is an .exe or a .cmd shim. */
export function resolveCommand(command: string, env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform !== 'win32') return command;
  if (isAbsolute(command) || command.includes('\\') || command.includes('/')) return command;
  const exts = (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    for (const ext of extname(command) ? [''] : exts) {
      const candidate = join(dir, command + ext.toLowerCase());
      if (existsSync(candidate)) return candidate;
    }
  }
  return command;
}

/** On Windows, .cmd/.bat shims can only be launched through cmd.exe, with every argument escaped. */
export function spawnSpec(command: string, args: string[], platform = process.platform): SpawnSpec {
  if (platform !== 'win32') return { file: command, args };
  const resolved = resolveCommand(command);
  if (/\.(exe|com)$/i.test(resolved)) return { file: resolved, args };
  const isShim = /\.(cmd|bat)$/i.test(resolved);
  const line = [resolved.replace(META, '^$1'), ...args.map((a) => escapeArgument(a, isShim))].join(' ');
  return { file: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], windowsVerbatimArguments: true };
}
