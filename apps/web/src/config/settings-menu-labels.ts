import { SettingsSurface } from '@genfeedai/contracts';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import type { SettingsScope } from './settings-menu-items.config';

/**
 * Catalog keys (`common.settings.menu.*`) for the Settings sidebar. The menu
 * config keeps English labels because routes, search and tests read them;
 * the sidebar shows the viewer's language through this table. A label with no
 * key stays as written. Only the personal pages are catalogued so far.
 */
const PERSONAL_LABEL_KEYS: Readonly<Record<string, string>> = {
  About: 'about',
  Desktop: 'desktop',
  Help: 'help',
  Notifications: 'notifications',
  Personal: 'personal',
  Progress: 'progress',
};

const GROUP_KEYS: Readonly<Record<string, string>> = {
  Account: 'account',
};

export function translateSettingsMenuItems(
  items: readonly MenuItemConfig[],
  scope: SettingsScope,
  translate: (key: string) => string,
): MenuItemConfig[] {
  if (scope !== SettingsSurface.PERSONAL) {
    return [...items];
  }

  return items.map((item) => {
    const labelKey = PERSONAL_LABEL_KEYS[item.label];
    const groupKey = item.group ? GROUP_KEYS[item.group] : undefined;

    return {
      ...item,
      group: groupKey ? translate(groupKey) : item.group,
      label: labelKey ? translate(labelKey) : item.label,
    };
  });
}
