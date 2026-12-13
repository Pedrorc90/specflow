import * as vscode from 'vscode';
import { migrateStateDir, migrationStatus } from '../core/index.js';
import { legacySettings, readSetting, type LegacySetting, type SettingKey } from './settings.js';

const current = () => vscode.workspace.getConfiguration('telar');
const legacy = () => vscode.workspace.getConfiguration('specflow');

export const setting = <T>(key: SettingKey): T | undefined => readSetting<T>(current(), legacy(), key);

export interface FolderMigrationHooks {
  /** A run is executing in this window. */
  isBusy(): boolean;
  /** Titles of the runs saved as running: in another window, or interrupted. */
  runningRuns(): Promise<string[]>;
  onMigrated(): void;
}

/** Offers to move `.specflow/` to `.telar/`; nothing moves without the user's click. */
export async function offerFolderMigration(repoRoot: string, hooks: FolderMigrationHooks): Promise<void> {
  const status = migrationStatus(repoRoot);
  if (status === 'none') return;
  if (status === 'conflict') {
    void vscode.window.showWarningMessage('Telar: existen `.specflow/` y `.telar/`. Se usa `.telar/` y no se ha tocado ninguna; revisa la antigua a mano.');
    return;
  }
  const migrate = 'Migrar';
  if ((await vscode.window.showInformationMessage('Telar: migrar `.specflow/` a `.telar/`', migrate)) !== migrate) return;
  try {
    const running = await hooks.runningRuns();
    if (hooks.isBusy()) {
      void vscode.window.showWarningMessage('Telar: hay un run ejecutándose. Espera a que pare y recarga la ventana para migrar.');
      return;
    }
    if (running.length) {
      const anyway = 'Migrar igualmente';
      const detail = `${running.join('\n')}\n\nMigra solo si se quedaron interrumpidos y no se están ejecutando en otra ventana.`;
      if ((await vscode.window.showWarningMessage('Telar: hay runs guardados como en marcha', { modal: true, detail }, anyway)) !== anyway) return;
      if (hooks.isBusy()) return;
    }
    const { staged } = await migrateStateDir(repoRoot);
    void vscode.window.showInformationMessage(
      staged ? 'Telar: carpeta migrada a `.telar/`. Haz commit del cambio antes de fusionar un run.' : 'Telar: carpeta migrada a `.telar/`.',
    );
  } catch (e) {
    void vscode.window.showErrorMessage(`Telar: no se pudo completar la migración. ${(e as Error).message}`);
  } finally {
    hooks.onMigrated();
  }
}

const NOTICE_KEY = 'legacySettingsNotice';
const TARGETS: Record<LegacySetting['scope'], vscode.ConfigurationTarget> = {
  global: vscode.ConfigurationTarget.Global,
  workspace: vscode.ConfigurationTarget.Workspace,
  workspaceFolder: vscode.ConfigurationTarget.WorkspaceFolder,
};

/** Shown once (per project when the old values live in the workspace): offers to copy `specflow.*` to `telar.*`. */
export async function offerSettingsCopy(context: vscode.ExtensionContext): Promise<void> {
  const pending = legacySettings(current(), legacy());
  if (!pending.length) return;
  const memento = pending.some((s) => s.scope !== 'global') ? context.workspaceState : context.globalState;
  if (memento.get(NOTICE_KEY)) return;
  await memento.update(NOTICE_KEY, true);

  const copy = 'Copiar';
  const keys = [...new Set(pending.map((s) => `specflow.${s.key}`))].join(', ');
  if ((await vscode.window.showInformationMessage(`Telar: se están usando ajustes antiguos (${keys}). ¿Copiarlos a \`telar.*\`?`, copy)) !== copy) return;
  try {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    for (const s of pending) await vscode.workspace.getConfiguration('telar', folder).update(s.key, s.value, TARGETS[s.scope]);
  } catch (e) {
    void vscode.window.showErrorMessage(`Telar: no se pudieron copiar los ajustes. ${(e as Error).message}`);
  }
}
