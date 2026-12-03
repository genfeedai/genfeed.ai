import { SettingsSurface } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import { buildSettingsMenuItems } from './settings-menu-items.config';

describe('buildSettingsMenuItems', () => {
  describe('personal scope', () => {
    const items = buildSettingsMenuItems({ scope: SettingsSurface.PERSONAL });

    it('shows the split personal pages plus Help', () => {
      expect(items.map((item) => item.label)).toEqual([
        'Personal',
        'Notifications',
        'Progress',
        'Help',
        'About',
      ]);
    });

    it('adds the Desktop page, before About, only in the Desktop app', () => {
      const desktopItems = buildSettingsMenuItems({
        isDesktop: true,
        scope: SettingsSurface.PERSONAL,
      });

      expect(desktopItems.map((item) => item.label)).toEqual([
        'Personal',
        'Notifications',
        'Progress',
        'Help',
        'Desktop',
        'About',
      ]);
      expect(desktopItems.find((i) => i.label === 'Desktop')?.href).toBe(
        APP_ROUTES.SETTINGS.DESKTOP,
      );
    });

    it('scopes every entry to the personal context', () => {
      expect(items.every((item) => item.hrefScope === 'personal')).toBe(true);
      expect(items.find((i) => i.label === 'Notifications')?.href).toBe(
        APP_ROUTES.SETTINGS.NOTIFICATIONS,
      );
      expect(items.find((i) => i.label === 'Progress')?.href).toBe(
        APP_ROUTES.SETTINGS.PROGRESS,
      );
      expect(items.find((i) => i.label === 'Help')?.href).toBe(
        APP_ROUTES.SETTINGS.HELP,
      );
    });

    it('keeps every personal page under Account', () => {
      expect(items.every((item) => item.group === 'Account')).toBe(true);
    });

    it('marks the Personal root as exact-match so it does not highlight Help', () => {
      expect(items.find((i) => i.label === 'Personal')?.isExactMatch).toBe(
        true,
      );
      expect(items.find((i) => i.label === 'Personal')?.href).toBe(
        APP_ROUTES.SETTINGS.PERSONAL,
      );
      expect(
        items.find((i) => i.label === 'Help')?.isExactMatch,
      ).toBeUndefined();
    });
  });

  describe('organization scope', () => {
    it('shows the organization pages plus the Brands and Models hubs (no Help)', () => {
      expect(
        buildSettingsMenuItems({ scope: SettingsSurface.ORGANIZATION }).map(
          (i) => i.label,
        ),
      ).toEqual([
        'General',
        'Modules',
        'Members',
        'Brands',
        'Models',
        'Agents',
        'Credits',
        'Usage',
      ]);
    });

    it('adds Subscription under Billing when organization billing is available (SaaS or EE)', () => {
      expect(
        buildSettingsMenuItems({
          scope: SettingsSurface.ORGANIZATION,
          isEnterprise: true,
        }).map((i) => i.label),
      ).toEqual([
        'General',
        'Modules',
        'Members',
        'Brands',
        'Models',
        'Agents',
        'Memory',
        'Credits',
        'Subscription',
        'Affiliates',
        'Earnings',
        'Usage',
      ]);
    });

    it('uses Organization and Billing groups', () => {
      expect(
        buildSettingsMenuItems({ scope: SettingsSurface.ORGANIZATION }).map(
          (item) => [item.label, item.group],
        ),
      ).toEqual([
        ['General', 'Organization'],
        ['Modules', 'Organization'],
        ['Members', 'Organization'],
        ['Brands', 'Organization'],
        ['Models', 'Organization'],
        ['Agents', 'Organization'],
        ['Credits', 'Billing'],
        ['Usage', 'Billing'],
      ]);
    });

    it('scopes every entry to the organization and marks General exact', () => {
      const items = buildSettingsMenuItems({
        scope: SettingsSurface.ORGANIZATION,
        isEnterprise: true,
      });
      expect(items.every((item) => item.hrefScope === 'organization')).toBe(
        true,
      );
      expect(items.find((i) => i.label === 'General')?.isExactMatch).toBe(true);
      expect(items.find((i) => i.label === 'General')?.href).toBe(
        APP_ROUTES.SETTINGS.GENERAL,
      );
    });

    it('hides Credits when the wallet is unavailable but preserves usage history', () => {
      const items = buildSettingsMenuItems({
        scope: SettingsSurface.ORGANIZATION,
        showCredits: false,
      });
      expect(items.find((i) => i.label === 'Credits')).toBeUndefined();
      expect(items.find((i) => i.label === 'Usage')?.href).toBe(
        APP_ROUTES.SETTINGS.USAGE,
      );
      expect(items.find((i) => i.label === 'Subscription')).toBeUndefined();
      expect(items.find((i) => i.label === 'Affiliates')).toBeUndefined();
      expect(items.find((i) => i.label === 'API Keys')).toBeUndefined();
      expect(items.find((i) => i.label === 'Integrations')).toBeUndefined();
      expect(items.find((i) => i.label === 'Webhooks')).toBeUndefined();
    });

    it('keeps Credits and Usage separate and points Brands and Models at their hubs', () => {
      const items = buildSettingsMenuItems({
        scope: SettingsSurface.ORGANIZATION,
      });
      expect(items.find((i) => i.label === 'Credits')?.href).toBe(
        '/settings/credits',
      );
      expect(items.find((i) => i.label === 'Usage')?.href).toBe(
        '/settings/usage',
      );
      expect(items.find((i) => i.label === 'Brands')?.href).toBe(
        '/settings/brands',
      );
      const models = items.find((i) => i.label === 'Models');
      expect(models?.href).toBe('/settings/models');
      expect(models?.isExactMatch).toBeUndefined();
    });

    it('points Agents at /settings/agents so the slug matches the label', () => {
      const items = buildSettingsMenuItems({
        scope: SettingsSurface.ORGANIZATION,
      });
      expect(items.find((i) => i.label === 'Agents')?.href).toBe(
        APP_ROUTES.SETTINGS.AGENTS,
      );
      expect(APP_ROUTES.SETTINGS.AGENTS).toBe('/settings/agents');
    });

    it('points Memory at /settings/memory when organization billing is on', () => {
      const items = buildSettingsMenuItems({
        isEnterprise: true,
        scope: SettingsSurface.ORGANIZATION,
      });
      expect(items.find((i) => i.label === 'Memory')?.href).toBe(
        APP_ROUTES.SETTINGS.MEMORY,
      );
      expect(APP_ROUTES.SETTINGS.MEMORY).toBe('/settings/memory');
    });
  });

  describe('brand scope', () => {
    const items = buildSettingsMenuItems({ scope: SettingsSurface.BRAND });
    it('keeps twelve focused destinations and moves workflow editors out of the menu', () => {
      expect(items.map((item) => [item.label, item.group, item.href])).toEqual([
        ['Profile', 'Brand', APP_ROUTES.SETTINGS.PROFILE],
        ['Socials', 'Brand', APP_ROUTES.SETTINGS.SOCIALS],
        ['Links', 'Brand', APP_ROUTES.SETTINGS.LINKS],
        ['Brand Kit', 'Brand', APP_ROUTES.SETTINGS.BRAND_KIT],
        ['Knowledge', 'Brand', APP_ROUTES.SETTINGS.KNOWLEDGE],
        ['Agent settings', 'Automation', APP_ROUTES.SETTINGS.AGENT],
        ['Publishing', 'Automation', APP_ROUTES.SETTINGS.PUBLISHING],
        ['Posting sets', 'Automation', APP_ROUTES.SETTINGS.POSTING_SETS],
        ['RSS sources', 'Automation', APP_ROUTES.SETTINGS.RSS_SOURCES],
        ['Readiness', 'Automation', APP_ROUTES.SETTINGS.READINESS],
        ['Skills', 'Automation', APP_ROUTES.SETTINGS.SKILLS],
        ['Usage', 'Usage', APP_ROUTES.SETTINGS.USAGE],
      ]);
      expect(items.every((item) => item.hrefScope === 'brand')).toBe(true);
      expect(items[0].isExactMatch).toBe(true);
    });
  });

  it('never mixes scopes: each scope carries a single hrefScope', () => {
    for (const scope of Object.values(SettingsSurface)) {
      const scopes = new Set(
        buildSettingsMenuItems({ scope }).map((item) => item.hrefScope),
      );
      expect(scopes.size).toBe(1);
    }
  });

  it('gives every item a label, href, and both icon variants', () => {
    for (const scope of Object.values(SettingsSurface)) {
      for (const item of buildSettingsMenuItems({
        scope,
        isEnterprise: true,
      })) {
        expect(item.label).toBeTruthy();
        expect(item.href).toBeTruthy();
        expect(item.outline).toBeDefined();
        expect(item.solid).toBeDefined();
      }
    }
  });
});

describe('collapsible sidebar groups', () => {
  const firstItems = (items: ReturnType<typeof buildSettingsMenuItems>) =>
    items.filter((item, index) => items[index - 1]?.group !== item.group);

  it.each([
    [SettingsSurface.ORGANIZATION, ['Organization', 'Billing']],
    [SettingsSurface.BRAND, ['Brand', 'Automation', 'Usage']],
  ])('lets every %s group header collapse', (scope, groups) => {
    const items = buildSettingsMenuItems({ isEnterprise: true, scope });
    const heads = firstItems(items);
    expect(heads.map((item) => item.group)).toEqual(groups);
    expect(heads.every((item) => item.isCollapsible === true)).toBe(true);
    expect(
      items
        .filter((item) => !heads.includes(item))
        .some((i) => i.isCollapsible),
    ).toBe(false);
  });

  it('keeps the single personal group open', () => {
    const items = buildSettingsMenuItems({ scope: SettingsSurface.PERSONAL });
    expect(items.some((item) => item.isCollapsible)).toBe(false);
  });
});
