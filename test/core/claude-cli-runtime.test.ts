import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeCliRuntime } from '../../src/core/agent/claude-cli-runtime.js';
import type { AgentEvent, AgentRequest } from '../../src/core/agent/runtime.js';
import { BUILTIN_SCHEMAS } from '../../src/core/schemas/builtin.js';

const fixture = (f: string) => fileURLToPath(new URL(`./fixtures/${f}`, import.meta.url));
// On Windows go through the .cmd shim, which exercises cmd.exe argument escaping end to end.
const claudePath = process.platform === 'win32' ? fixture('fake-claude.cmd') : `node ${fixture('fake-claude.mjs')}`;

let cwd: string;
let events: AgentEvent[];
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'specflow-cli-'));
  events = [];
  delete process.env.FAKE_CLAUDE_MODE;
});
afterEach(() => rm(cwd, { recursive: true, force: true }));

const request = (patch: Partial<AgentRequest> = {}): AgentRequest => ({
  runId: 'r1',
  phaseId: 'implement',
  role: 'implementer',
  model: 'claude-opus-5-5',
  systemPrompt: 'You are the implementer.\nLine two with "quotes" & ampersand % percent.',
  inputs: { requirements: { items: [] }, 'context/tech.md': '# Tech\nNode 22' },
  tools: ['fs.read', 'fs.write', 'shell.allowlisted', 'jira.read'],
  shellAllow: ['npm test'],
  skills: [],
  cwd,
  outputSchema: BUILTIN_SCHEMAS.design!,
  feedback: 'Fix "R2" | keep <tests>',
  onEvent: (e) => events.push(e),
  ...patch,
});

describe.skipIf(process.platform !== 'win32')('ClaudeCliRuntime (fake CLI via cmd shim)', () => {
  const runtime = new ClaudeCliRuntime({ claudePath, eurPerUsd: 0.9 });

  it('passes schema, tools and prompts intact and parses the result', async () => {
    const r = await runtime.run(request());
    const echo = (r.json as { echo: Record<string, any> }).echo;

    const { $id: _id, ...schema } = BUILTIN_SCHEMAS.design!;
    expect(echo.schema).toEqual(schema);
    expect(echo.systemPrompt).toBe(request().systemPrompt);
    expect(echo.tools).toBe('Bash,Edit,Glob,Grep,Read,Write');
    expect(echo.allowedTools).toContain('Bash(npm test:*)');
    expect(echo.allowedTools).toContain('Bash(git diff:*)');
    expect(echo.args).toEqual(expect.arrayContaining(['--permission-mode', 'dontAsk', '--model', 'claude-opus-5-5']));
    expect(echo.stdin).toContain('Fix "R2" | keep <tests>');
    expect(echo.stdin).toContain('## context/tech.md');
    expect(echo.resume).toBeNull();
    expect(echo.disallowed).toEqual(['Read(./.specflow/runs/**)', 'Read(./.specflow/worktrees/**)']);
    expect(echo.cwd.toLowerCase()).toBe(cwd.toLowerCase());

    expect(r.sessionId).toBe('sess-123');
    expect(r.usage).toEqual({ tokensIn: 150, tokensOut: 20, costEur: 0.45 });
    expect(events).toEqual(
      expect.arrayContaining([
        { type: 'warning', text: 'tool "jira.read" has no Claude Code equivalent; ignored' },
        { type: 'step', text: 'Reading inputs' },
        { type: 'tool_call', tool: 'Read', input: { file_path: 'a.ts' } },
        { type: 'permission_denied', tool: 'Bash', input: { command: 'rm -rf /' } },
      ]),
    );
  });

  it('resumes the given session and passes an empty tool list as ""', async () => {
    const r = await runtime.run(request({ resumeSession: 'sess-prev', tools: [] }));
    const echo = (r.json as { echo: Record<string, any> }).echo;
    expect(echo.resume).toBe('sess-prev');
    expect(echo.tools).toBe('');
    expect(echo.allowedTools).toEqual([]);
  });

  it('returns undefined json when structured output retries are exhausted (executor retries)', async () => {
    process.env.FAKE_CLAUDE_MODE = 'schema';
    const r = await runtime.run(request());
    expect(r.json).toBeUndefined();
    expect(r.usage.costEur).toBeCloseTo(0.45);
  });

  it('rejects on execution errors and on crashes without result', async () => {
    process.env.FAKE_CLAUDE_MODE = 'error';
    await expect(runtime.run(request())).rejects.toThrow('error_during_execution: api down');
    process.env.FAKE_CLAUDE_MODE = 'crash';
    await expect(runtime.run(request())).rejects.toThrow(/exited 3 without a result[\s\S]*boom/);
  });
});
