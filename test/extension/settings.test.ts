import { describe, expect, it } from 'vitest';
import { legacySettings, readSetting, type Inspected, type SettingsSource } from '../../src/extension/settings.js';

const source = (values: Record<string, Inspected>): SettingsSource => ({ inspect: (key) => values[key] });
const defaults = { runtime: { defaultValue: 'claude' }, eurPerUsd: { defaultValue: 0.9 } };

describe('specflow.* settings fallback', () => {
  it('reads the old value when telar.* only has its default', () => {
    expect(readSetting(source(defaults), source({ runtime: { globalValue: 'fake' } }), 'runtime')).toBe('fake');
  });

  it('prefers an explicit telar.* value, even a falsy one', () => {
    const current = source({ weeklyBudgetEur: { defaultValue: 5, globalValue: 0 } });
    const legacy = source({ weeklyBudgetEur: { workspaceValue: 20 } });
    expect(readSetting(current, legacy, 'weeklyBudgetEur')).toBe(0);
    expect(legacySettings(current, legacy)).toEqual([]);
  });

  it('falls back to the default when neither is set', () => {
    expect(readSetting(source(defaults), source({}), 'eurPerUsd')).toBe(0.9);
    expect(legacySettings(source(defaults), source({}))).toEqual([]);
  });

  it('lists what to copy with its scope', () => {
    const legacy = source({ runtime: { globalValue: 'claude', workspaceValue: 'fake' } });
    expect(legacySettings(source(defaults), legacy)).toEqual([
      { key: 'runtime', scope: 'global', value: 'claude' },
      { key: 'runtime', scope: 'workspace', value: 'fake' },
    ]);
  });
});
