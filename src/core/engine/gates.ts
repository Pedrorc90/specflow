import { evaluate } from '../expr/expr.js';
import type { Gate } from '../workflow/schema.js';

export interface CommandOptions {
  /** Added to the process environment. */
  env?: Record<string, string>;
  timeoutMs?: number;
}

export interface CommandRunner {
  run(command: string, cwd: string, options?: CommandOptions): Promise<{ exitCode: number; output: string }>;
}

export interface GateContext {
  gate: Gate;
  artifact: unknown;
  cwd: string;
}

export type GateOutcome = { result: 'pass' | 'fail' | 'ask'; by: string; reason?: string };

export interface GateEvaluator {
  evaluate(ctx: GateContext): Promise<GateOutcome>;
}

/** Dispatches on gate.type. agent-review needs an agent: the engine runs it. eval is still a stub that defers to a human. */
export class DefaultGateEvaluator implements GateEvaluator {
  constructor(private readonly commands: CommandRunner) {}

  async evaluate({ gate, artifact, cwd }: GateContext): Promise<GateOutcome> {
    switch (gate.type) {
      case 'none':
        return { result: 'pass', by: 'none' };
      case 'human':
        if (gate.auto_if && evaluate(gate.auto_if, artifact)) return { result: 'pass', by: 'auto_if', reason: gate.auto_if };
        return { result: 'ask', by: 'human' };
      case 'command': {
        const { exitCode, output } = await this.commands.run(gate.command!, cwd);
        const passed = gate.expect_fail ? exitCode !== 0 : exitCode === 0;
        const reason = passed ? undefined : `${gate.command} exited ${exitCode}${gate.expect_fail ? ' (expected failure)' : ''}\n${tail(output)}`;
        return { result: passed ? 'pass' : 'fail', by: 'command', reason };
      }
      case 'eval':
      case 'agent-review':
        return { result: 'ask', by: 'human', reason: `${gate.type} gate not implemented yet` };
    }
  }
}

const tail = (s: string, lines = 20) => s.split('\n').slice(-lines).join('\n');
