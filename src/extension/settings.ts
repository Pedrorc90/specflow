/** Settings renamed from `specflow.*` to `telar.*`: the old values are still read, never deleted. */
export const SETTING_KEYS = ['runtime', 'claudePath', 'eurPerUsd', 'weeklyBudgetEur'] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export interface Inspected {
  defaultValue?: unknown;
  globalValue?: unknown;
  workspaceValue?: unknown;
  workspaceFolderValue?: unknown;
}

/** The part of `vscode.WorkspaceConfiguration` used here (structural, so it can be tested without vscode). */
export interface SettingsSource {
  inspect(key: string): Inspected | undefined;
}

export interface LegacySetting {
  key: SettingKey;
  scope: 'global' | 'workspace' | 'workspaceFolder';
  value: unknown;
}

const explicit = (i: Inspected | undefined): unknown => i?.workspaceFolderValue ?? i?.workspaceValue ?? i?.globalValue;

/** Explicit `telar.*` value, else explicit `specflow.*` value, else the default. */
export function readSetting<T>(current: SettingsSource, legacy: SettingsSource, key: SettingKey): T | undefined {
  const inspected = current.inspect(key);
  return (explicit(inspected) ?? explicit(legacy.inspect(key)) ?? inspected?.defaultValue) as T | undefined;
}

/** Old values still in effect because `telar.*` does not set that key, with the scope to copy each one to. */
export function legacySettings(current: SettingsSource, legacy: SettingsSource): LegacySetting[] {
  return SETTING_KEYS.filter((key) => explicit(current.inspect(key)) === undefined).flatMap((key) => {
    const old = legacy.inspect(key);
    const all: LegacySetting[] = [
      { key, scope: 'global', value: old?.globalValue },
      { key, scope: 'workspace', value: old?.workspaceValue },
      { key, scope: 'workspaceFolder', value: old?.workspaceFolderValue },
    ];
    return all.filter((s) => s.value !== undefined);
  });
}
