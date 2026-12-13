import * as vscode from 'vscode';
import type { EditorPort } from '../host/editor-port.js';
import type { EditorAction } from '../shared/protocol.js';

const show = async (path: string, options: vscode.TextDocumentShowOptions = {}) => {
  await vscode.window.showTextDocument(vscode.Uri.file(path), { viewColumn: vscode.ViewColumn.Beside, ...options });
};

export const vscodeEditorPort: EditorPort = {
  openFile: (path, line) => show(path, { preview: true, ...(line ? { selection: new vscode.Range(line - 1, 0, line - 1, 0) } : {}) }),
  openArtifact: (path) => show(path, { preview: true }),
  openContext: (path) => show(path),
  copyToClipboard: async (text) => {
    await vscode.env.clipboard.writeText(text);
    void vscode.window.showInformationMessage('Copiado al portapapeles.');
  },
  notify: (level, text) => void (level === 'error' ? vscode.window.showErrorMessage(`Telar: ${text}`) : vscode.window.showInformationMessage(text)),
};

/** Executes an action the server asked this client for. */
export async function runEditorAction(port: EditorPort, a: EditorAction): Promise<void> {
  switch (a.action) {
    case 'openFile':
      return port.openFile(a.path, a.line);
    case 'openArtifact':
      return port.openArtifact(a.path);
    case 'openContext':
      return port.openContext(a.path);
    case 'copyToClipboard':
      return port.copyToClipboard(a.text);
    case 'notify':
      return port.notify(a.level, a.text);
  }
}
