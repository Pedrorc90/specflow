import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentRequest, AgentResult, AgentRuntime } from './runtime.js';
import { spawnSpec } from './spawn-command.js';
import { toolPolicy } from './tool-policy.js';

/** Telar's own state: never readable by agents. */
const PRIVATE_PATHS = ['./.telar/runs/**', './.telar/worktrees/**'];

export interface ClaudeCliOptions {
  /** Executable name or path; default `claude` from PATH. */
  claudePath?: string;
  /** Converts the CLI's `total_cost_usd` into the engine's currency. */
  eurPerUsd?: number;
  /** Kill the process after this long (ms). Default 30 min. */
  timeoutMs?: number;
}

/** Subset of Claude Code's `stream-json` messages that the runtime reads. */
type StreamMessage =
  | { type: 'system'; subtype: string; session_id?: string }
  | { type: 'assistant'; message: { content: { type: string; name?: string; input?: unknown; text?: string }[] } }
  | {
      type: 'result';
      subtype: string;
      is_error: boolean;
      session_id?: string;
      result?: string;
      errors?: string[];
      structured_output?: unknown;
      total_cost_usd: number;
      usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
      permission_denials?: { tool_name: string; tool_input?: unknown }[];
    }
  | { type: string };

/**
 * Runs each phase as a headless `claude -p` process in the repo: structured output validated by the CLI
 * against the artifact schema, least-privilege tools, `dontAsk` permissions, and resumable sessions.
 */
/**
 * With `dontAsk` a command outside the allowlist is denied without the agent knowing why,
 * so it is told which ones it may run. Grants nothing: the rules stay in `--allowedTools`.
 */
export function shellNote(allowedTools: string[]): string {
  const commands = allowedTools.flatMap((rule) => /^Bash\((.+):\*\)$/.exec(rule)?.[1] ?? []);
  if (!commands.length) return '';
  return [
    '',
    '',
    '## Shell commands',
    'Bash only runs commands that start with one of these prefixes; anything else is denied:',
    ...commands.map((c) => `- \`${c}\``),
    'Use them exactly as written (extra arguments after the prefix are fine).',
  ].join('\n');
}

export class ClaudeCliRuntime implements AgentRuntime {
  constructor(private readonly options: ClaudeCliOptions = {}) {}

  async run(req: AgentRequest): Promise<AgentResult> {
    const policy = toolPolicy(req.tools, req.shellAllow);
    for (const t of policy.ignored) req.onEvent({ type: 'warning', text: `tool "${t}" has no Claude Code equivalent; ignored` });
    if (req.skills.length) req.onEvent({ type: 'warning', text: `skills not wired yet: ${req.skills.join(', ')}` });

    const tmp = await mkdtemp(join(tmpdir(), 'telar-agent-'));
    try {
      // Multi-line text never goes on the command line (cmd.exe would split it): system prompt via file, task via stdin.
      const promptFile = join(tmp, 'system.md');
      await writeFile(promptFile, req.systemPrompt + shellNote(policy.allowedTools), 'utf8');
      const { $id: _id, ...schema } = req.outputSchema;

      const args = [
        '-p',
        '--output-format', 'stream-json',
        '--verbose',
        '--model', req.model,
        '--permission-mode', 'dontAsk',
        '--append-system-prompt-file', promptFile,
        '--json-schema', JSON.stringify(schema),
        '--tools', policy.tools.join(','),
        // Other runs' artifacts are not context for this one (Read rules also cover Glob/Grep).
        '--disallowedTools', ...PRIVATE_PATHS.map((p) => `Read(${p})`),
        ...(req.resumeSession ? ['--resume', req.resumeSession] : []),
        ...(policy.allowedTools.length ? ['--allowedTools', ...policy.allowedTools] : []),
      ];
      return await this.exec(args, buildTask(req), req);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }

  private exec(args: string[], stdin: string, req: AgentRequest): Promise<AgentResult> {
    const spec = spawnSpec(this.options.claudePath ?? 'claude', args);
    return new Promise((resolve, reject) => {
      const child = spawn(spec.file, spec.args, {
        cwd: req.cwd,
        windowsVerbatimArguments: spec.windowsVerbatimArguments,
        timeout: this.options.timeoutMs ?? 30 * 60_000,
        windowsHide: true,
      });
      let buffer = '';
      let stderr = '';
      let sessionId: string | undefined;
      let result: Extract<StreamMessage, { type: 'result' }> | undefined;

      const handle = (line: string) => {
        let msg: StreamMessage;
        try {
          msg = JSON.parse(line) as StreamMessage;
        } catch {
          return; // non-JSON noise
        }
        if (msg.type === 'system' && 'session_id' in msg && msg.session_id) sessionId = msg.session_id;
        else if (msg.type === 'assistant' && 'message' in msg) {
          for (const block of msg.message.content) {
            if (block.type === 'tool_use' && block.name) req.onEvent({ type: 'tool_call', tool: block.name, input: block.input });
            else if (block.type === 'text' && block.text?.trim()) req.onEvent({ type: 'step', text: block.text.slice(0, 500) });
          }
        } else if (msg.type === 'result') result = msg as typeof result;
      };

      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        buffer += chunk;
        let nl: number;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (line) handle(line);
        }
      });
      child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr = (stderr + d).slice(-4000)));
      child.on('error', (e) => reject(new Error(`could not start Claude Code (${spec.file}): ${e.message}`)));
      child.on('close', (code) => {
        if (buffer.trim()) handle(buffer.trim());
        if (!result) return reject(new Error(`Claude Code exited ${code} without a result\n${stderr.trim()}`));
        for (const d of result.permission_denials ?? []) req.onEvent({ type: 'permission_denied', tool: d.tool_name, input: d.tool_input });

        const u = result.usage ?? {};
        const tokensIn = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        const tokensOut = u.output_tokens ?? 0;
        req.onEvent({ type: 'tokens', tokensIn, tokensOut });
        const usage = { tokensIn, tokensOut, costEur: result.total_cost_usd * (this.options.eurPerUsd ?? 1) };

        if (result.is_error || result.subtype !== 'success') {
          const detail = [result.subtype, ...(result.errors ?? []), result.result ?? ''].filter(Boolean).join(': ');
          // Invalid structured output is recoverable by the executor's retry loop; other errors are not.
          if (result.subtype === 'error_max_structured_output_retries') return resolve({ json: undefined, usage, sessionId: result.session_id ?? sessionId });
          return reject(new Error(`Claude Code failed: ${detail}`));
        }
        resolve({ json: result.structured_output ?? parseJson(result.result), usage, sessionId: result.session_id ?? sessionId });
      });

      child.stdin.end(stdin, 'utf8');
    });
  }
}

function parseJson(text?: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The user turn: phase, run input, artifacts and context, then any feedback. */
export function buildTask(req: AgentRequest): string {
  const parts = [`# Phase: ${req.phaseId}`, `Produce the "${String(req.outputSchema.$id ?? req.phaseId)}" artifact as structured output.`];
  for (const [key, value] of Object.entries(req.inputs)) {
    parts.push(`## ${key}`, typeof value === 'string' ? value : '```json\n' + JSON.stringify(value, null, 2) + '\n```');
  }
  if (req.feedback) parts.push('## Feedback to address', req.feedback);
  return parts.join('\n\n') + '\n';
}
