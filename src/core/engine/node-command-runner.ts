import { spawn } from 'node:child_process';
import type { CommandOptions, CommandRunner } from './gates.js';

/** Runs gate commands through the system shell, capturing combined output. */
export class NodeCommandRunner implements CommandRunner {
  constructor(private readonly timeoutMs = 10 * 60_000) {}

  run(command: string, cwd: string, options: CommandOptions = {}): Promise<{ exitCode: number; output: string }> {
    return new Promise((resolve) => {
      const env = options.env ? { ...process.env, ...options.env } : undefined;
      const child = spawn(command, { cwd, env, shell: true, timeout: options.timeoutMs ?? this.timeoutMs, windowsHide: true });
      let output = '';
      child.stdout.on('data', (d) => (output += d));
      child.stderr.on('data', (d) => (output += d));
      child.on('error', (e) => resolve({ exitCode: -1, output: output + e.message }));
      // Windows can report negative codes as unsigned 32-bit (e.g. 4294963238 for -4058 / ENOENT).
      child.on('close', (code) => resolve({ exitCode: code === null ? -1 : code > 0x7fffffff ? code - 2 ** 32 : code, output }));
    });
  }
}
