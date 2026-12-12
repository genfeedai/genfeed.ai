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

/** Every label and group of every shell menu, once, as `[menu, text]` rows. */
const SHELL_TEXTS: Array<[string, string]> = Object.entries(
  SHELL_MENUS,
).flatMap(([menu, items]) =>
  [...new Set(items.flatMap((item) => [item.label, item.group ?? '']))]
    .filter((text) => text !== '')
    .map((text): [string, string] => [menu, text]),
);

const USED_KEYS: Array<[string]> = [
  ...new Set(SHELL_TEXTS.map(([, text]) => translateMenuLabel(text, markKey))),
].map((marked): [string] => [marked.replace(MARKED, '$1')]);

describe('translateMenuItems', () => {
  it.each(SHELL_TEXTS)(
    'has a catalog key for the %s menu text %s',
    (_menu, text) => {
      expect(translateMenuLabel(text, markKey)).toMatch(MARKED);
    },
  );

  describe.each([
    ['English', en],
    ['French', fr],
    ['German', de],
    ['Spanish', es],
  ])('the %s catalog', (_language, catalog) => {
    it.each(USED_KEYS)('has the menu key %s', (key) => {
      expect(catalog.menu).toHaveProperty(key);
    });
  });

  it.each([
    [en, 'For you'],
    [fr, 'Pour vous'],
    [de, 'Für dich'],
    [es, 'Para ti'],
  ] as const)(
    'localizes the personalized feed and keeps its route',
    (catalog, expected) => {
      const labels: Record<string, string> = catalog.menu;
      const items = translateMenuItems(
        DISCOVERY_MENU_ITEMS,
        (key) => labels[key],
      );
      expect(items[0]).toMatchObject({
        label: expected,
        href: '/discovery/feed',
      });
    },
  );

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
