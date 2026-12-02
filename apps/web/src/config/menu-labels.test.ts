import { SettingsSurface } from '@genfeedai/contracts';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import { describe, expect, it } from 'vitest';
import de from '../../messages/de/common.json';
import en from '../../messages/en/common.json';
import es from '../../messages/es/common.json';
import fr from '../../messages/fr/common.json';
import { ANALYTICS_MENU_ITEMS } from './analytics-menu-items.config';
import { AUTOMATION_MENU_ITEMS } from './automation-menu-items.config';
import { CONNECTORS_MENU_ITEMS } from './connectors-menu-items.config';
import { DISCOVERY_MENU_ITEMS } from './discovery-menu-items.config';
import { LIBRARY_MENU_ITEMS } from './library-menu-items.config';
import { APP_MENU_ITEMS } from './menu-items.config';
import { translateMenuItems, translateMenuLabel } from './menu-labels';
import { ORG_MENU_ITEMS } from './org-menu-items.config';
import { PUBLISHING_MENU_ITEMS } from './publishing-menu-items.config';
import { buildSettingsMenuItems } from './settings-menu-items.config';

const SETTINGS_OPTIONS = {
  isDesktop: true,
  isEnterprise: true,
  showCredits: true,
};

const SHELL_MENUS: Record<string, readonly MenuItemConfig[]> = {
  analytics: ANALYTICS_MENU_ITEMS,
  app: APP_MENU_ITEMS,
  automation: AUTOMATION_MENU_ITEMS,
  connectors: CONNECTORS_MENU_ITEMS,
  discovery: DISCOVERY_MENU_ITEMS,
  library: LIBRARY_MENU_ITEMS,
  org: ORG_MENU_ITEMS,
  publishing: PUBLISHING_MENU_ITEMS,
  settingsBrand: buildSettingsMenuItems({
    ...SETTINGS_OPTIONS,
    scope: SettingsSurface.BRAND,
  }),
  settingsOrganization: buildSettingsMenuItems({
    ...SETTINGS_OPTIONS,
    scope: SettingsSurface.ORGANIZATION,
  }),
  settingsPersonal: buildSettingsMenuItems({
    ...SETTINGS_OPTIONS,
    scope: SettingsSurface.PERSONAL,
  }),
};

const MARKED = /^\[(\w+)\]$/;

function markKey(key: string): string {
  return `[${key}]`;
}

describe('translateMenuItems', () => {
  it.each(Object.entries(SHELL_MENUS))(
    'has a catalog key for every label and group of the %s menu',
    (_name, items) => {
      const untranslated = translateMenuItems(items, markKey).flatMap((item) =>
        [item.label, item.group ?? '']
          .filter((text) => text !== '' && !MARKED.test(text))
          .map((text) => `${item.href}: ${text}`),
      );

      expect(untranslated).toEqual([]);
    },
  );

  it.each([
    ['English', en],
    ['French', fr],
    ['German', de],
    ['Spanish', es],
  ])('finds every used key in the %s catalog', (_language, catalog) => {
    const known = new Set(Object.keys(catalog.menu));
    const used = Object.values(SHELL_MENUS).flatMap((items) =>
      translateMenuItems(items, markKey).flatMap((item) =>
        [item.label, item.group ?? ''].map((text) => MARKED.exec(text)?.[1]),
      ),
    );

    expect(used.filter((key) => key && !known.has(key))).toEqual([]);
  });

  it('keeps routes and leaves a label it has no key for as written', () => {
    const translated = translateMenuItems(
      [
        { href: '/posts', label: 'Posts' },
        { href: '/acme', label: 'Acme account' },
      ],
      (key) => `fr:${key}`,
    );

    expect(translated).toEqual([
      { href: '/posts', label: 'fr:posts' },
      { href: '/acme', label: 'Acme account' },
    ]);
  });

  it.each([
    ['Messages', 'fr:messages'],
    ['Connectors', 'fr:connectors'],
    ['Organization', 'fr:organization'],
    ['Acme', 'Acme'],
  ])('translates the section title %s', (label, expected) => {
    expect(translateMenuLabel(label, (key) => `fr:${key}`)).toBe(expected);
  });
});
