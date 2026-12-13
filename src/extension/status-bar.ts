import * as vscode from 'vscode';
import type { RunSummary } from '../shared/protocol.js';

/** Gates waiting for the user in every repo; undefined runs = no server. */
export class GatesStatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem('telar.gates', vscode.StatusBarAlignment.Left, 50);

  constructor(private readonly listRuns: () => Promise<RunSummary[] | undefined>) {
    this.item.name = 'Telar: gates pendientes';
    this.item.show();
    void this.refresh();
  }

  get text(): string {
    return this.item.text;
  }

  async refresh(): Promise<void> {
    const runs = await this.listRuns().catch(() => undefined);
    if (!runs) {
      this.item.text = '$(debug-disconnect) Telar';
      this.item.tooltip = 'Telar no está arrancado. Clic para arrancarlo.';
      this.item.command = 'telar.start';
      this.item.backgroundColor = undefined;
      return;
    }
    const waiting = runs.filter((r) => r.pendingGate);
    this.item.text = waiting.length ? `$(bell-dot) Telar: ${waiting.length}` : '$(check) Telar';
    this.item.tooltip = waiting.length
      ? ['Esperan tu decisión:', ...waiting.map((r) => `${r.repo.name} · ${r.title} · ${r.currentPhase.name}`)].join('\n')
      : 'Telar: nada espera tu decisión.';
    this.item.command = 'telar.openInbox';
    this.item.backgroundColor = waiting.length ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
  }

  dispose(): void {
    this.item.dispose();
  }
}
