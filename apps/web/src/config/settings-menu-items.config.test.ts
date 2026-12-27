import { SettingsSurface } from '@genfeedai/contracts';
import { isSettingsModalPageId } from '@genfeedai/contracts/constants';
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
      expect(desktopItems.find((i) => i.label === 'Desktop')?.pageId).toBe(
        'personal/desktop',
      );
    });

    it('keeps every personal page under Account', () => {
      expect(items.every((item) => item.group === 'Account')).toBe(true);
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
        'Agent policies',
        'Agent connections',
        'Integrations',
        'API keys',
        'Webhooks',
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
        'Agent policies',
        'Memory',
        'Agent connections',
        'Integrations',
        'API keys',
        'Webhooks',
        'Credits',
        'Subscription',
        'Affiliates',
        'Earnings',
        'Usage',
      ]);
    });

    it('groups the pages by what they are about', () => {
      expect(
        buildSettingsMenuItems({ scope: SettingsSurface.ORGANIZATION }).map(
          (item) => [item.label, item.group],
        ),
      ).toEqual([
        ['General', 'Organization'],
        ['Modules', 'Organization'],
        ['Members', 'Organization'],
        ['Brands', 'Organization'],
        ['Models', 'AI'],
        ['Agent policies', 'AI'],
        ['Agent connections', 'Connections'],
        ['Integrations', 'Connections'],
        ['API keys', 'Connections'],
        ['Webhooks', 'Connections'],
        ['Credits', 'Billing'],
        ['Usage', 'Billing'],
      ]);
    });

    it('hides Credits when the wallet is unavailable but preserves usage history', () => {
      const items = buildSettingsMenuItems({
        scope: SettingsSurface.ORGANIZATION,
        showCredits: false,
      });
      expect(items.find((i) => i.label === 'Credits')).toBeUndefined();
      expect(items.find((i) => i.label === 'Usage')?.pageId).toBe(
        'organization/usage',
      );
      expect(items.find((i) => i.label === 'Subscription')).toBeUndefined();
      expect(items.find((i) => i.label === 'Affiliates')).toBeUndefined();
    });
  });

  describe('brand scope', () => {
    const items = buildSettingsMenuItems({ scope: SettingsSurface.BRAND });
    it('lists what the brand is, its channels and its agent, and moves workflow editors out of the menu', () => {
      expect(
        items.map((item) => [item.label, item.group, item.pageId]),
      ).toEqual([
        ['Profile', 'Brand', 'brand/profile'],
        ['Links', 'Brand', 'brand/links'],
        ['Brand Kit', 'Brand', 'brand/brand-kit'],
        ['Knowledge', 'Brand', 'brand/knowledge'],
        ['Accounts', 'Channels', 'brand/accounts'],
        ['Publishing', 'Channels', 'brand/publishing'],
        ['Posting sets', 'Channels', 'brand/posting-sets'],
        ['Agent settings', 'Agent', 'brand/agent'],
        ['Skills', 'Agent', 'brand/skills'],
        ['Usage', 'Usage', 'brand/usage'],
      ]);
    });
  });

  it('opens a page of its own scope that the window has, for every entry', () => {
    for (const scope of Object.values(SettingsSurface)) {
      for (const item of buildSettingsMenuItems({
        isDesktop: true,
        isEnterprise: true,
        scope,
      })) {
        expect(item.pageId.split('/')[0]).toBe(scope);
        expect(isSettingsModalPageId(item.pageId)).toBe(true);
      }
    }
  });
});
