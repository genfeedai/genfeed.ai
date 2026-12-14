import { beforeEach, describe, expect, it } from 'bun:test';
import type { DesktopKeyValueStore } from './store.service';
import {
  electronMockState,
  resetElectronMockState,
} from './test-support/electron.mock';

const { DesktopLoginItemService } = await import('./login-item.service');

function createMemoryStore(): DesktopKeyValueStore {
  const map = new Map<string, string>();
  return {
    deleteValue: async (key) => {
      map.delete(key);
    },
    getValue: async (key) => map.get(key) ?? null,
    getValueSync: (key) => map.get(key) ?? null,
    setValue: async (key, value) => {
      map.set(key, value);
    },
    setValueSync: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('DesktopLoginItemService', () => {
  beforeEach(() => {
    resetElectronMockState();
  });

  it('defaults openAtLogin to false and does not enable OS login item on startup', () => {
    const store = createMemoryStore();
    const service = new DesktopLoginItemService(store);

    expect(service.getSettings()).toEqual({ openAtLogin: false });
    service.syncOnStartup();
    expect(electronMockState.app.loginItemSettingsCalls).toEqual([]);
  });

  it('persists opt-in openAtLogin and applies OS login item settings', () => {
    const store = createMemoryStore();
    const service = new DesktopLoginItemService(store);

    expect(service.setSettings({ openAtLogin: true })).toEqual({
      openAtLogin: true,
    });
    expect(service.getSettings()).toEqual({ openAtLogin: true });
    expect(electronMockState.app.loginItemSettingsCalls).toEqual([
      { openAtLogin: true },
    ]);

    service.syncOnStartup();
    expect(electronMockState.app.loginItemSettingsCalls).toEqual([
      { openAtLogin: true },
      { openAtLogin: true },
    ]);

    expect(service.setSettings({ openAtLogin: false })).toEqual({
      openAtLogin: false,
    });
    expect(electronMockState.app.loginItemSettingsCalls).toEqual([
      { openAtLogin: true },
      { openAtLogin: true },
      { openAtLogin: false },
    ]);
  });
});
