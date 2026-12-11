/**
 * Maps the provider-neutral tool names used in workflow YAML (`fs.read`, `shell.allowlisted`…)
 * to Claude Code built-in tools and permission rules. Least privilege: anything not listed is unavailable,
 * and Bash only runs commands that match the allowlist.
 */

export interface ToolPolicy {
  /** `--tools`: built-in tools made available to the agent. */
  tools: string[];
  /** `--allowedTools`: rules approved without asking (with `dontAsk`, everything else is denied). */
  allowedTools: string[];
  /** YAML tools with no Claude Code equivalent yet (e.g. MCP integrations not configured). */
  ignored: string[];
}

const READ = ['Read', 'Glob', 'Grep'];

/** Read-only git/fs commands always allowed when the phase has shell access. */
export const DEFAULT_SHELL_ALLOW = ['git status', 'git diff', 'git log', 'git show', 'ls'];

export function toolPolicy(yamlTools: string[], shellAllow: string[] = []): ToolPolicy {
  const tools = new Set<string>();
  const bash = new Set<string>();
  const ignored: string[] = [];

  for (const t of yamlTools) {
    switch (t) {
      case 'fs.read':
      case 'search':
        READ.forEach((x) => tools.add(x));
        break;
      case 'fs.write':
        ['Read', 'Write', 'Edit'].forEach((x) => tools.add(x));
        break;
      case 'shell.allowlisted':
        [...DEFAULT_SHELL_ALLOW, ...shellAllow].forEach((c) => bash.add(c));
        break;
      case 'git.diff':
        ['git diff', 'git status', 'git log'].forEach((c) => bash.add(c));
        break;
      default:
        ignored.push(t);
    }
  }

  if (bash.size) tools.add('Bash');
  const ordered = [...tools].sort();
  const bashRules = [...bash].sort().map((cmd) => `Bash(${cmd}:*)`);
  return { tools: ordered, allowedTools: [...ordered.filter((t) => t !== 'Bash'), ...bashRules], ignored };
}
