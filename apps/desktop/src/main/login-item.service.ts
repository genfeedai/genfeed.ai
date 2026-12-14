import type { IDesktopLoginItemSettings } from '@genfeedai/contracts/desktop';
import { app } from 'electron';
import type { DesktopKeyValueStore } from './store.service';

const OPEN_AT_LOGIN_KEY = 'desktop.openAtLogin';

/**
 * Opt-in open-at-login setting for Genfeed Desktop. Off by default: the OS
 * login item is never enabled unless the user explicitly turns it on.
 */
export class DesktopLoginItemService {
  constructor(private readonly store: DesktopKeyValueStore) {}

  getSettings(): IDesktopLoginItemSettings {
    return {
      openAtLogin: this.store.getValueSync(OPEN_AT_LOGIN_KEY) === 'true',
    };
  }

  setSettings(settings: IDesktopLoginItemSettings): IDesktopLoginItemSettings {
    const openAtLogin = settings.openAtLogin === true;
    this.store.setValueSync(OPEN_AT_LOGIN_KEY, openAtLogin ? 'true' : 'false');
    this.applyOsLoginItem(openAtLogin);
    return { openAtLogin };
  }

  syncOnStartup(): void {
    const { openAtLogin } = this.getSettings();
    if (openAtLogin) {
      this.applyOsLoginItem(true);
    }
  }

  private applyOsLoginItem(openAtLogin: boolean): void {
    if (typeof app.setLoginItemSettings !== 'function') {
      return;
    }
    try {
      app.setLoginItemSettings({ openAtLogin });
    } catch {
      // Unsupported platforms or restricted sandboxes keep the stored preference.
    }
  }
}
