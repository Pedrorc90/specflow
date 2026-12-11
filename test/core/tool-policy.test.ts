import { describe, expect, it } from 'vitest';
import { toolPolicy } from '../../src/core/agent/tool-policy.js';

describe('toolPolicy', () => {
  it('maps read-only phases without shell', () => {
    expect(toolPolicy(['fs.read', 'search'])).toEqual({ tools: ['Glob', 'Grep', 'Read'], allowedTools: ['Glob', 'Grep', 'Read'], ignored: [] });
  });

  it('gives no tools when the phase declares none', () => {
    expect(toolPolicy([])).toEqual({ tools: [], allowedTools: [], ignored: [] });
  });

  it('allows Bash only for allowlisted command prefixes', () => {
    const p = toolPolicy(['fs.write', 'shell.allowlisted'], ['npm test']);
    expect(p.tools).toEqual(['Bash', 'Edit', 'Read', 'Write']);
    expect(p.allowedTools).not.toContain('Bash');
    expect(p.allowedTools).toEqual(expect.arrayContaining(['Bash(npm test:*)', 'Bash(git diff:*)', 'Edit', 'Read', 'Write']));
  });

  it('git.diff grants only read-only git', () => {
    expect(toolPolicy(['git.diff']).allowedTools).toEqual(['Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git status:*)']);
  });

  it('reports integrations it cannot map', () => {
    expect(toolPolicy(['jira.read', 'sentry.read']).ignored).toEqual(['jira.read', 'sentry.read']);
  });
});
