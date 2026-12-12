import {
  APP_ROUTES,
  NATIVE_SECONDARY_APPS,
} from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import {
  APP_RAIL_REGISTRY,
  getActiveAppId,
  getAppRailHref,
  isAppRailPathEnabled,
} from '@/components/shell/app-rail/app-rail.registry';
import { ANALYTICS_MENU_ITEMS } from './analytics-menu-items.config';
import { NEWSLETTER_MENU_ITEMS } from './newsletter-menu-items.config';
import { PUBLISHING_MENU_ITEMS } from './publishing-menu-items.config';

describe('Newsletter module entry points', () => {
  it('owns all five newsletter destinations without split navigation', () => {
    expect(NEWSLETTER_MENU_ITEMS.map((item) => item.label)).toEqual([
      'Issues',
      'Write',
      'Subscribers',
      'Analytics',
      'Settings',
    ]);
    expect(NEWSLETTER_MENU_ITEMS.map((item) => item.href)).toEqual([
      APP_ROUTES.NEWSLETTER.ISSUES,
      APP_ROUTES.NEWSLETTER.WRITE,
      APP_ROUTES.NEWSLETTER.SUBSCRIBERS,
      APP_ROUTES.NEWSLETTER.ANALYTICS,
      APP_ROUTES.NEWSLETTER.SETTINGS,
    ]);
    expect(
      PUBLISHING_MENU_ITEMS.some((item) => item.label === 'Newsletter'),
    ).toBe(false);
    expect(
      ANALYTICS_MENU_ITEMS.some((item) => item.label === 'Newsletter'),
    ).toBe(false);
    expect(ANALYTICS_MENU_ITEMS.some((item) => item.label === 'Accounts')).toBe(
      true,
    );
  });
  it('opens the optional app for the selected brand and preserves deep-link search', () => {
    const app = APP_RAIL_REGISTRY.find((item) => item.id === 'newsletter');
    expect(app).toBeDefined();
    if (!app) throw new Error('Newsletter must be registered');
    expect(app.group).toBe('app');
    expect(NATIVE_SECONDARY_APPS.newsletter.organizationModuleId).toBe(
      'publishing',
    );
    expect(
      getAppRailHref(app, {
        orgSlug: 'acme',
        brandAwareSlug: 'coffee',
        preservedSearch: '?from=2026-12-01&page=2',
      }),
    ).toBe('/acme/coffee/newsletter/issues?from=2026-12-01&page=2');
    expect(
      getActiveAppId(
        APP_RAIL_REGISTRY,
        '/acme/coffee/newsletter/issues/issue-1',
      ),
    ).toBe('newsletter');
    expect(
      isAppRailPathEnabled('/acme/coffee/newsletter/write', {
        publishing: false,
      }),
    ).toBe(false);
  });
});
