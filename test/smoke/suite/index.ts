import * as assert from 'node:assert/strict';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { TelarClient } from '../../../src/client/telar-client.js';
import type { TelarApi } from '../../../src/extension/extension.js';

const EXTENSION_ID = 'specflow.telar';
const COMMANDS = ['telar.open', 'telar.newRun', 'telar.resumeRun', 'telar.start', 'telar.openTaskDiff'];
const { repoId, runId } = JSON.parse(process.env.TELAR_SMOKE!) as { repoId: string; runId: string };

const repo = vscode.workspace.workspaceFolders![0]!.uri.fsPath;
const tasksMd = join(repo, '.telar', 'runs', runId, 'artifacts', 'tasks.md');
let api: TelarApi;

async function until<T>(probe: () => T | Promise<T>): Promise<NonNullable<Awaited<T>>> {
  for (let i = 0; i < 100; i++) {
    const value = await probe();
    if (value) return value as NonNullable<Awaited<T>>;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for: ${probe}`);
}

const tabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs);

const checks: Array<[string, () => Promise<void>]> = [
  [
    'activates in a workspace containing .telar',
    async () => {
      const ext = vscode.extensions.getExtension<TelarApi>(EXTENSION_ID);
      assert.ok(ext, `extension ${EXTENSION_ID} not found`);
      api = await ext.activate();
      assert.ok(ext.isActive);
    },
  ],
  [
    'registers its commands',
    async () => {
      const registered = new Set(await vscode.commands.getCommands(true));
      for (const id of COMMANDS) assert.ok(registered.has(id), `missing command ${id}`);
    },
  ],
  ['connects to the server and shows the pending gates in the status bar', async () => void (await until(() => api.statusText().includes('Telar: 1')))],
  [
    'opens the file a client without an editor asks for',
    async () => {
      const web = await TelarClient.connect(process.env.TELAR_HOME!);
      await web.call('openArtifact', { repoId, runId, artifact: 'tasks' });
      web.close();
      await until(() => vscode.window.visibleTextEditors.some((e) => e.document.uri.fsPath.toLowerCase() === tasksMd.toLowerCase()));
    },
  ],
  [
    'offers the diff of the implemented task over tasks.md and opens it natively',
    async () => {
      const lens = await until(async () => {
        const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', vscode.Uri.file(tasksMd));
        return lenses.find((l) => l.command?.command === 'telar.openTaskDiff');
      });
      assert.match(lens.command!.title, /Ver diff \(\+1 −0\)/);
      await vscode.commands.executeCommand(lens.command!.command, ...lens.command!.arguments!);
      await until(() => tabs().some((t) => t.label.startsWith('Tarea 1')));
      const doc = await until(() => vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'telar-diff'));
      assert.equal(doc.getText().trim(), 'hello');
    },
  ],
];

// Entry point called by the VS Code test host.
export async function run(): Promise<void> {
  const failures: string[] = [];
  for (const [name, check] of checks) {
    try {
      await check();
      console.log(`  ✓ ${name}`);
    } catch (err) {
      console.error(`  ✗ ${name}\n    ${(err as Error).message}`);
      failures.push(name);
    }
  }
  if (failures.length) throw new Error(`${failures.length} smoke check(s) failed`);
}
