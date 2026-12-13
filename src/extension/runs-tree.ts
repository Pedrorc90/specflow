import * as vscode from 'vscode';
import type { RunSummary } from '../shared/protocol.js';

const ICONS: Record<RunSummary['status'], [string, string?]> = {
  awaiting_gate: ['bell-dot', 'charts.yellow'],
  running: ['sync~spin', 'charts.blue'],
  queued: ['clock'],
  paused: ['debug-pause'],
  failed: ['error', 'charts.red'],
  done: ['pass', 'charts.green'],
  cancelled: ['circle-slash'],
};

// Pending gates first, then active runs, then finished ones; newest first inside each group.
const ORDER: Record<RunSummary['status'], number> = { awaiting_gate: 0, running: 1, queued: 2, paused: 3, failed: 4, done: 5, cancelled: 6 };

/** Sidebar list of runs; clicking one opens it in the Telar panel. */
export class RunsTreeProvider implements vscode.TreeDataProvider<RunSummary> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly listRuns: () => Promise<RunSummary[]>) {}

  refresh(): void {
    this.emitter.fire();
  }

  async getChildren(element?: RunSummary): Promise<RunSummary[]> {
    if (element || !vscode.workspace.workspaceFolders?.length) return [];
    const runs = await this.listRuns().catch(() => []);
    return runs.sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.updatedAt.localeCompare(a.updatedAt));
  }

  getTreeItem(run: RunSummary): vscode.TreeItem {
    const item = new vscode.TreeItem(run.title, vscode.TreeItemCollapsibleState.None);
    const [icon, color] = ICONS[run.status];
    item.id = run.runId;
    item.iconPath = new vscode.ThemeIcon(icon, color ? new vscode.ThemeColor(color) : undefined);
    item.description = run.pendingGate ? `⏸ ${run.currentPhase.name}` : run.currentPhase.name;
    item.tooltip = new vscode.MarkdownString(
      [`**${run.title}**`, `${run.workflow.name} · ${run.status}`, run.pendingGate?.subject, run.costEur ? `${run.costEur.toFixed(2)} €` : undefined]
        .filter(Boolean)
        .join('\n\n'),
    );
    item.contextValue = run.status;
    item.command = { command: 'telar.openRun', title: 'Abrir run', arguments: [run.repo.id, run.runId] };
    return item;
  }
}
