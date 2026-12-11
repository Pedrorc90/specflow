// Stand-in for `claude -p --output-format stream-json`: echoes what it received so tests can
// assert argument escaping, then emits a scripted result. Behaviour via FAKE_CLAUDE_MODE.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const stdin = readFileSync(0, 'utf8');
const flag = (name) => args[args.indexOf(name) + 1];
const allowedFrom = args.indexOf('--allowedTools');
const echo = {
  args,
  stdin,
  schema: JSON.parse(flag('--json-schema')),
  systemPrompt: readFileSync(flag('--append-system-prompt-file'), 'utf8'),
  tools: flag('--tools'),
  allowedTools: allowedFrom >= 0 ? args.slice(allowedFrom + 1) : [],
  resume: args.includes('--resume') ? flag('--resume') : null,
  disallowed: args.slice(args.indexOf('--disallowedTools') + 1, args.indexOf('--disallowedTools') + 3),
  cwd: process.cwd(),
};
const mode = process.env.FAKE_CLAUDE_MODE ?? 'ok';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n');

out({ type: 'system', subtype: 'init', session_id: 'sess-123', tools: [] });
out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Reading inputs' }, { type: 'tool_use', name: 'Read', input: { file_path: 'a.ts' } }] } });
const base = { session_id: 'sess-123', total_cost_usd: 0.5, usage: { input_tokens: 100, cache_read_input_tokens: 50, output_tokens: 20 } };
if (mode === 'crash') {
  process.stderr.write('boom');
  process.exit(3);
} else if (mode === 'error') {
  out({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['api down'], ...base });
} else if (mode === 'schema') {
  out({ type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, errors: [], ...base });
} else {
  out({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: { echo }, permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'rm -rf /' } }], ...base });
}
