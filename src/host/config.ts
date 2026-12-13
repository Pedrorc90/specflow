import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

const RepoEntry = z.object({ id: z.string().min(1), path: z.string().min(1), name: z.string().min(1) });

const Config = z.object({
  repos: z.array(RepoEntry).default([]),
  /** `claude` runs every phase with `claude -p`; `fake` returns sample artifacts at no cost. */
  runtime: z.enum(['claude', 'fake']).default('claude'),
  claudePath: z.string().min(1).default('claude'),
  eurPerUsd: z.number().positive().default(0.9),
  /** 0 or missing = no weekly budget shown. */
  weeklyBudgetEur: z.number().min(0).optional(),
  /** How the web UI opens files: `{path}` and `{line}` are replaced. Empty shows them in the page. IntelliJ: `idea://open?file={path}&line={line}`. */
  editorUrl: z.string().default('vscode://file/{path}:{line}'),
  port: z.number().int().min(0).max(65535).default(7317),
  maxConcurrentRuns: z.number().int().min(1).default(2),
});

export type RepoEntry = z.infer<typeof RepoEntry>;
export type TelarConfig = z.infer<typeof Config>;

/** Machine-wide state: config, server.json and logs. `TELAR_HOME` isolates tests and demos from the real one. */
export function telarHome(): string {
  return process.env.TELAR_HOME || join(homedir(), '.telar');
}

const configFile = (home: string) => join(home, 'config.json');

async function readRaw(home: string): Promise<Record<string, unknown>> {
  const file = configFile(home);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw e;
  }
  try {
    return JSON.parse(text.replace(/^﻿/, '')) as Record<string, unknown>;
  } catch (e) {
    throw new Error(`${file} no es JSON válido: ${(e as Error).message}`);
  }
}

export async function loadConfig(home: string): Promise<TelarConfig> {
  const parsed = Config.safeParse(await readRaw(home));
  if (!parsed.success) {
    throw new Error(`${configFile(home)} no es válido: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}

/** Replaces only `repos`: settings edited by hand while the server runs are kept. */
export async function saveRepos(home: string, repos: RepoEntry[]): Promise<void> {
  const raw = await readRaw(home);
  await mkdir(home, { recursive: true });
  const tmp = `${configFile(home)}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify({ ...raw, repos }, null, 2) + '\n', 'utf8');
  await rename(tmp, configFile(home));
}
