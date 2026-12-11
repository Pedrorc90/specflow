import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';

const EXTENSION_ID = 'specflow.specflow';
const COMMANDS = ['specflow.openFactory', 'specflow.newRun', 'specflow.resumeRun'];

const checks: Array<[string, () => Promise<void>]> = [
  [
    'activates in a workspace containing .specflow',
    async () => {
      const ext = vscode.extensions.getExtension(EXTENSION_ID);
      assert.ok(ext, `extension ${EXTENSION_ID} not found`);
      await ext.activate();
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
