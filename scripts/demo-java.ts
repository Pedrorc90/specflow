/**
 * `npm run demo:repo -- --java [<folder>]`: a minimal Maven repo (one service, one test) and a Bugfix run on it,
 * in process, with fake agents but real Maven, real git worktree and the commands Telar detects.
 * The fake reproducer writes a failing test; the fake fixer corrects the service.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTelar, FakeRuntime, type AgentRequest, type AgentResult, type AgentRuntime } from '../src/core/index.js';

const hasMaven = () => {
  try {
    execFileSync('mvn', ['-v'], { stdio: 'ignore', shell: process.platform === 'win32' });
    return true;
  } catch {
    return false;
  }
};

if (!hasMaven()) {
  console.log('No se encuentra `mvn` en el PATH: la demo Java necesita Maven. Nada que hacer.');
  process.exit(0);
}

const folder = process.argv.slice(2).find((a) => !a.startsWith('--'));
const base = folder ? resolve(folder) : mkdtempSync(join(tmpdir(), 'telar-demo-java-'));
const repo = join(base, 'demo-java');

const POM = `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>demo</groupId>
  <artifactId>demo-java</artifactId>
  <version>0.0.1</version>
  <properties>
    <maven.compiler.release>17</maven.compiler.release>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.junit.jupiter</groupId>
      <artifactId>junit-jupiter</artifactId>
      <version>5.11.4</version>
      <scope>test</scope>
    </dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin>
        <artifactId>maven-surefire-plugin</artifactId>
        <version>3.5.2</version>
      </plugin>
    </plugins>
  </build>
</project>
`;

const service = (discount: string) => `package demo;

public class PriceService {
    /** Price after a percentage discount, e.g. 10 → 10 % off. */
    public double discounted(double price, int percent) {
        return ${discount};
    }
}
`;

const TEST = `package demo;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class PriceServiceTest {
    @Test
    void noDiscountKeepsThePrice() {
        assertEquals(100.0, new PriceService().discounted(100.0, 0), 1e-9);
    }
}
`;

const REPRO = `package demo;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class ReproTest {
    @Test
    void tenPercentOff() {
        assertEquals(180.0, new PriceService().discounted(200.0, 10), 1e-9);
    }
}
`;

const write = (file: string, text: string) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
};
write('pom.xml', POM);
write('src/main/java/demo/PriceService.java', service('price - percent')); // the bug: subtracts the percent, not the share
write('src/test/java/demo/PriceServiceTest.java', TEST);
write('.gitignore', 'target/\n');
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
git('init', '-q');
git('add', '-A');
git('-c', 'user.name=Telar', '-c', 'user.email=telar@localhost', 'commit', '-q', '-m', 'init');

/** Sample artifacts from FakeRuntime; the code phases also change the code, as a real agent would. */
class JavaDemoRuntime implements AgentRuntime {
  private readonly fake = new FakeRuntime();
  async run(req: AgentRequest): Promise<AgentResult> {
    const put = async (file: string, text: string) => {
      await mkdir(dirname(join(req.cwd, file)), { recursive: true });
      await writeFile(join(req.cwd, file), text);
    };
    if (req.phaseId === 'reproduce') await put('src/test/java/demo/ReproTest.java', REPRO);
    if (req.phaseId === 'fix') await put('src/main/java/demo/PriceService.java', service('price * (100 - percent) / 100.0'));
    return this.fake.run(req);
  }
}

const { engine, store, project } = await createTelar({
  repoRoot: repo,
  bundledWorkflowsDir: fileURLToPath(new URL('../workflows', import.meta.url)),
  bundledTemplatesDir: fileURLToPath(new URL('../templates', import.meta.url)),
  runtime: new JavaDemoRuntime(),
});

const p = await project();
console.log(`Repo: ${repo}\nComandos: ${p.source} · setup «${p.commands.setup}» · test «${p.commands.test}» · test_one «${p.commands.test_one}»\n`);

let state = await engine.create('bugfix', { ticket: 'java-1', slug: 'descuento' }, {});
console.log(`run ${state.runId} (Bugfix) — Maven tarda un poco en cada gate\n`);
state = await engine.step(state.runId);
while (state.status === 'awaiting_gate') {
  console.log(`  ⏸ gate de «${state.currentPhase}» → aprobar`);
  state = await engine.resolveGate(state.runId, { decision: 'approve' });
}

const events = await store.readEvents(state.runId);
for (const e of events.filter((e) => e.type === 'gate.evaluated' || e.type === 'phase.passed' || e.type === 'phase.failed')) {
  console.log(`  ${e.type} ${e.phase ?? ''} ${e.result ?? ''} ${e.by ?? ''}`);
}
console.log(`\nstatus: ${state.status}${state.status === 'done' ? '' : ` — ${JSON.stringify(state.phases[state.currentPhase])}`}`);
process.exit(state.status === 'done' ? 0 : 1);
