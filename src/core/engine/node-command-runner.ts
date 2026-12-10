import { spawn } from 'node:child_process';
import type { CommandRunner } from './gates.js';

/** Runs gate commands through the system shell, capturing combined output. */
export class NodeCommandRunner implements CommandRunner {
  constructor(private readonly timeoutMs = 10 * 60_000) {}

  run(command: string, cwd: string): Promise<{ exitCode: number; output: string }> {
    return new Promise((resolve) => {
      const child = spawn(command, { cwd, shell: true, timeout: this.timeoutMs });
      let output = '';
      child.stdout.on('data', (d) => (output += d));
      child.stderr.on('data', (d) => (output += d));
      child.on('error', (e) => resolve({ exitCode: -1, output: output + e.message }));
      child.on('close', (code) => resolve({ exitCode: code ?? -1, output }));
    });
  }
}
