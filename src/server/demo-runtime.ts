import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeRuntime, type AgentRequest, type AgentResult, type AgentRuntime } from '../core/index.js';

/** `runtime: fake`: sample artifacts, but each task does change a file so there is a diff to review. */
export class DemoRuntime implements AgentRuntime {
  private readonly fake = new FakeRuntime();

  async run(req: AgentRequest): Promise<AgentResult> {
    if (req.phaseId === 'implement') {
      await mkdir(join(req.cwd, 'src'), { recursive: true });
      await appendFile(join(req.cwd, 'src', 'demo.txt'), 'Cambio de prueba del runtime fake\n');
    }
    return this.fake.run(req);
  }
}
