import type { SettingsModalScope } from '@genfeedai/contracts/constants';

/**
 * The pages the Settings modal can show, per scope, keyed by the last segment
 * of the menu item's path. Each is the component its route renders (see the
 * `*SettingsPages` files). Models and the scene elements are not here: they
 * own a toolbar of their own.
 */
export const SETTINGS_MODAL_PAGE_IDS: Record<
  SettingsModalScope,
  readonly string[]
> = {
  brand: [
    'accounts',
    'agent',
    'brand-kit',
    'knowledge',
    'links',
    'posting-sets',
    'profile',
    'publishing',
    'rss-sources',
    'skills',
    'usage',
  ],
  organization: [
    'agent-connections',
    'agents',
    'api-keys',
    'brands',
    'credits',
    'earnings',
    'general',
    'integrations',
    'members',
    'memory',
    'modules',
    'referrals',
    'subscription',
    'usage',
    'webhooks',
  ],
  personal: [
    'about',
    'desktop',
    'help',
    'notifications',
    'personal',
    'progress',
  ],
};

/** The pages inside a page, which the menu shows as their parent. */
export const SETTINGS_MODAL_SUBPAGE_IDS: Partial<
  Record<SettingsModalScope, Readonly<Record<string, readonly string[]>>>
> = {
  brand: {
    agent: ['context', 'learning', 'receipts'],
    'brand-kit': ['rules', 'setup'],
  },
};
