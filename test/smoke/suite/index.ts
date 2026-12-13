import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { setting } from '../../../src/extension/migration.js';

const EXTENSION_ID = 'specflow.telar';
const COMMANDS = ['telar.openFactory', 'telar.newRun', 'telar.resumeRun'];

const checks: Array<[string, () => Promise<void>]> = [
  [
    'activates in a workspace containing .telar',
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
  [
    'reads an old specflow.* setting from the workspace',
    async () => {
      assert.equal(setting('runtime'), 'fake'); // only specflow.runtime is set
      assert.equal(setting('eurPerUsd'), 0.5); // telar.* wins over specflow.*
      assert.equal(setting('claudePath'), 'claude'); // neither: default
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
