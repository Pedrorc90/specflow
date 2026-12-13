import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { runTests } from '@vscode/test-electron';
import { TelarClient } from '../../src/client/telar-client.js';
import { FakeRuntime, type AgentRequest, type AgentRuntime } from '../../src/core/index.js';
import { startServer } from '../../src/server/serve.js';
import { Sandbox, until } from '../helpers.js';

const root = resolve(import.meta.dirname, '../..');

/** Fake agents whose tasks do change a file, so there is a diff to open. */
class WritingRuntime implements AgentRuntime {
  private readonly inner = new FakeRuntime();
  async run(req: AgentRequest) {
    if (req.phaseId === 'implement') await writeFile(join(req.cwd, 'hello.txt'), 'hello\n');
    return this.inner.run(req);
  }
}

// An isolated server with a run whose first task waits for review; never the user's.
const box = await Sandbox.create();
const server = await startServer({ home: box.home, assets: root, port: 0, runtime: new WritingRuntime() });
let failed = false;
try {
  const client = await TelarClient.connect(box.home);
  const { id: repoId, path } = await client.call('addRepo', { path: await box.repo('smoke') });
  const runId = await client.call('newRun', { repoId, workflowId: 'feature', input: { slug: 'login' }, description: 'Entrar con la cuenta de Google' });
  for (let subject = ''; subject !== 'task:1'; ) {
    subject = await until(async () => {
      const s = (await client.call('listRuns', {}))[0]?.pendingGate?.subject;
      return s === subject ? undefined : s;
    }, 60_000);
    if (subject !== 'task:1') await client.call('resolveGate', { repoId, runId, decision: 'approve' });
  }

  await runTests({
    extensionDevelopmentPath: root,
    extensionTestsPath: resolve(root, 'dist/test/smoke-suite.cjs'),
    extensionTestsEnv: { TELAR_HOME: box.home, TELAR_SMOKE: JSON.stringify({ repoId, runId }) },
    launchArgs: [path, '--disable-extensions', '--disable-workspace-trust'],
  });
  client.close();
} catch (err) {
  console.error('Smoke test failed:', err);
  failed = true;
} finally {
  await server.close();
  await box.remove().catch(() => undefined);
}
process.exit(failed ? 1 : 0);
