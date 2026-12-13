import { realpath } from 'node:fs/promises';
import { isAbsolute, relative } from 'node:path';
import * as vscode from 'vscode';
import { launchServer } from '../client/launcher.js';
import { TelarClient, type ServerPush } from '../client/telar-client.js';
import { telarHome } from '../host/config.js';
import { findServer } from '../server/server-file.js';

const RETRY_MS = 5000;

export interface Session {
  client: TelarClient;
  /** The registered repo this window works in. */
  repoId: string;
}

/**
 * This window's link to the Telar server. In the background it only attaches to a server that is already
 * running; starting one or registering the repo happens on demand and after asking.
 */
export class ServerConnection implements vscode.Disposable {
  private client: TelarClient | undefined;
  private repoId: string | undefined;
  private connecting: Promise<void> | undefined;
  private opening: Promise<Session> | undefined;
  private disposed = false;
  private readonly timer: NodeJS.Timeout;

  constructor(
    /** Path of `telar.cjs`. */
    private readonly script: string,
    private readonly onPush: (m: ServerPush, repoId: string | undefined) => void,
    private readonly onChanged: () => void,
  ) {
    this.timer = setInterval(() => void this.attach().catch(() => undefined), RETRY_MS);
    void this.attach().catch(() => undefined);
  }

  /** The session if there is one, without bothering the user. */
  async current(): Promise<Session | undefined> {
    await this.attach().catch(() => undefined);
    return this.client && this.repoId ? { client: this.client, repoId: this.repoId } : undefined;
  }

  /** The running server, whatever repo this window has open. */
  async attached(): Promise<TelarClient | undefined> {
    await this.attach().catch(() => undefined);
    return this.client;
  }

  /** Starts the server if it is not running and connects to it. */
  async start(): Promise<void> {
    const home = telarHome();
    if (!(await findServer(home))) {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Arrancando Telar…' }, () =>
        launchServer({ home, script: this.script, node: 'node' }),
      );
    }
    await this.attach();
    if (!this.client) throw new Error('No se pudo conectar con Telar.');
  }

  /** The session, asking to start the server and to register the repo if needed. */
  ensure(): Promise<Session> {
    this.opening ??= this.open().finally(() => (this.opening = undefined));
    return this.opening;
  }

  private async open(): Promise<Session> {
    const path = folder();
    if (!path) throw new Error('Telar necesita una carpeta abierta.');
    if (!this.client && !(await findServer(telarHome()))) {
      const start = 'Arrancar Telar';
      const answer = await vscode.window.showInformationMessage('Telar no está arrancado.', { modal: true, detail: 'El servidor seguirá en marcha aunque cierres VS Code. Para pararlo: telar stop' }, start);
      if (answer !== start) throw new Error('Telar no está arrancado.');
    }
    await this.start();
    if (!this.client) throw new Error('Se ha perdido la conexión con Telar.');
    if (!this.repoId) {
      const add = 'Registrar repo';
      const answer = await vscode.window.showInformationMessage('Este repo no está registrado en Telar.', { modal: true, detail: path }, add);
      if (answer !== add) throw new Error('Este repo no está registrado en Telar.');
      await this.enter((await this.client.call('addRepo', { path })).id);
    }
    return { client: this.client, repoId: this.repoId! };
  }

  private attach(): Promise<void> {
    if ((this.client && this.repoId) || this.disposed) return Promise.resolve();
    this.connecting ??= this.connect().finally(() => (this.connecting = undefined));
    return this.connecting;
  }

  private async connect(): Promise<void> {
    if (!this.client) {
      const home = telarHome();
      if (!(await findServer(home))) return;
      const client = await TelarClient.connect(home, {
        push: (m) => this.onPush(m, this.repoId),
        close: () => {
          if (this.client !== client) return;
          this.client = undefined;
          this.repoId = undefined;
          this.onChanged();
        },
      });
      if (this.disposed) return client.close();
      this.client = client;
      this.onChanged();
    }
    const path = folder();
    if (!path) return;
    const here = await realpath(path).catch(() => path);
    const repo = (await this.client.call('listRepos')).find((r) => contains(r.path, here));
    if (repo) await this.enter(repo.id);
  }

  /** This window works in the repo: it also opens the files the web UI asks for. */
  private async enter(repoId: string): Promise<void> {
    await this.client?.call('attachEditor', { repoId });
    this.repoId = repoId;
    this.onChanged();
  }

  dispose(): void {
    this.disposed = true;
    clearInterval(this.timer);
    this.client?.close();
  }
}

const folder = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

function contains(root: string, path: string): boolean {
  const rel = relative(root, path);
  return !rel.startsWith('..') && !isAbsolute(rel);
}
