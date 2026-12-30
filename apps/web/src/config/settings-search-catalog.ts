import { SETTINGS_SURFACE_LABELS, SettingsSurface } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
  createOrganizationAppRoute,
  getSettingsLandingPath,
  type SettingsModalPageId,
} from '@genfeedai/contracts/constants';
import type {
  SettingsSearchCatalogOptions,
  SettingsSearchHrefContext,
  SettingsSearchItem,
} from '@/props/ui/settings-search/settings-search.props';
import { PERSONAL_SETTINGS_ANCHOR } from './personal-settings-anchor';
import { buildSettingsMenuItems } from './settings-menu-items.config';

const WHITESPACE_RUN_PATTERN = /\s+/u;

/** What a menu page is about, for the pages whose name alone does not say. */
const PAGE_SEARCH_DETAILS: Partial<
  Record<SettingsModalPageId, { description: string; keywords: string[] }>
> = {
  'brand/agent': {
    description: 'Identity, default models and writing models for the agent',
    keywords: ['settings', 'models', 'defaults'],
  },
  'brand/agent/context': {
    description: 'Context layers, prompts and memories',
    keywords: ['memory', 'prompts'],
  },
  'brand/agent/learning': {
    description: 'Feedback and content memory',
    keywords: ['feedback', 'memory'],
  },
  'brand/agent/receipts': {
    description: 'Generation inputs and outcomes',
    keywords: ['generation', 'audit'],
  },
  'brand/content-rules': {
    description: 'Structure, delivery, positioning and examples',
    keywords: ['harness', 'structure', 'delivery', 'thesis', 'examples'],
  },
};

const BRAND_SECTION_ITEMS: SettingsSearchItem[] = [
  {
    id: 'brand:writing-voice',
    scope: SettingsSurface.BRAND,
    group: 'Brand Kit',
    label: 'Writing voice',
    description:
      'Tone, style, audience, writing rules, hooks, examples and platform overrides',
    href: APP_ROUTES.SETTINGS.BRAND_KIT_VOICE,
    keywords: ['voice', 'tone', 'style', 'writing', 'hooks', 'exemplars'],
  },
  {
    id: 'brand:strategy',
    scope: SettingsSurface.BRAND,
    group: 'Brand Kit',
    label: 'Strategy',
    description: 'Topics, goals, platforms and publishing frequency',
    href: APP_ROUTES.SETTINGS.BRAND_KIT_STRATEGY,
    keywords: ['strategy', 'topics', 'goals', 'frequency'],
  },
  {
    id: 'brand:guided-setup',
    scope: SettingsSurface.BRAND,
    group: 'Brand Kit',
    label: 'Guided setup',
    description: 'Brand identity interview',
    href: APP_ROUTES.SETTINGS.BRAND_KIT_SETUP,
    keywords: ['interview', 'setup', 'identity'],
  },
  {
    id: 'brand:references',
    scope: SettingsSurface.BRAND,
    group: 'Library',
    label: 'References',
    description: 'Reusable characters, training and availability',
    href: APP_ROUTES.LIBRARY.REFERENCES,
    keywords: ['references', 'characters', 'training', 'availability'],
  },
];

const PERSONAL_SECTION_ITEMS: SettingsSearchItem[] = [
  {
    description: 'Theme, language, and account profile',
    group: 'Account',
    href: `${APP_ROUTES.SETTINGS.PERSONAL}#${PERSONAL_SETTINGS_ANCHOR.APPEARANCE}`,
    id: `personal-section:${PERSONAL_SETTINGS_ANCHOR.APPEARANCE}`,
    keywords: ['theme', 'dark', 'light', 'system', 'appearance'],
    label: 'Appearance',
    scope: SettingsSurface.PERSONAL,
  },
  {
    description: 'The language the app interface is shown in',
    group: 'Account',
    href: `${APP_ROUTES.SETTINGS.PERSONAL}#${PERSONAL_SETTINGS_ANCHOR.LANGUAGE}`,
    id: `personal-section:${PERSONAL_SETTINGS_ANCHOR.LANGUAGE}`,
    keywords: ['locale', 'language', 'translation'],
    label: 'Language',
    scope: SettingsSurface.PERSONAL,
  },
  {
    description: 'Show the model picker when you ask for something',
    group: 'Account',
    href: `${APP_ROUTES.SETTINGS.PERSONAL}#${PERSONAL_SETTINGS_ANCHOR.MODEL_PICKER}`,
    id: `personal-section:${PERSONAL_SETTINGS_ANCHOR.MODEL_PICKER}`,
    keywords: ['model', 'models', 'picker', 'advanced', 'auto'],
    label: 'Choose models myself',
    scope: SettingsSurface.PERSONAL,
  },
  {
    description: 'See where you are signed in and sign devices out',
    group: 'Account',
    href: `${APP_ROUTES.SETTINGS.PERSONAL}#${PERSONAL_SETTINGS_ANCHOR.DEVICES}`,
    id: `personal-section:${PERSONAL_SETTINGS_ANCHOR.DEVICES}`,
    keywords: [
      'devices',
      'sessions',
      'sign out',
      'log out',
      'browser',
      'security',
    ],
    label: 'Devices',
    scope: SettingsSurface.PERSONAL,
  },
  {
    description: 'Scan a code with the Genfeed app to sign in',
    group: 'Account',
    href: `${APP_ROUTES.SETTINGS.PERSONAL}#${PERSONAL_SETTINGS_ANCHOR.PHONE_SIGN_IN}`,
    id: `personal-section:${PERSONAL_SETTINGS_ANCHOR.PHONE_SIGN_IN}`,
    keywords: ['phone', 'mobile', 'app', 'qr', 'code', 'sign in', 'login'],
    label: 'Sign in on your phone',
    scope: SettingsSurface.PERSONAL,
  },
  {
    description: 'Workflow and video generation emails',
    group: 'Account',
    href: APP_ROUTES.SETTINGS.NOTIFICATIONS,
    id: `personal-section:${PERSONAL_SETTINGS_ANCHOR.EMAIL_NOTIFICATIONS}`,
    keywords: ['email', 'notifications', 'workflow', 'video'],
    label: 'Email Notifications',
    scope: SettingsSurface.PERSONAL,
  },
  {
    description: 'Review every setup step',
    group: 'Account',
    href: APP_ROUTES.SETTINGS.PROGRESS,
    id: `personal-section:${PERSONAL_SETTINGS_ANCHOR.SETUP_CHECKLIST}`,
    keywords: ['setup', 'checklist', 'onboarding', 'progress'],
    label: 'Setup checklist',
    scope: SettingsSurface.PERSONAL,
  },
];

function uniqueKeywords(values: Array<string | undefined>): string[] {
  return [
    ...new Set(
      values
        .flatMap((value) => (value ? value.split(WHITESPACE_RUN_PATTERN) : []))
        .map((value) => value.trim().toLowerCase())
        .filter((value) => value.length > 0),
    ),
  ];
}

function itemsForScope(
  scope: SettingsSurface,
  options: SettingsSearchCatalogOptions,
): SettingsSearchItem[] {
  return buildSettingsMenuItems({
    isEnterprise: options.isEnterprise,
    scope,
    showCredits: options.showCredits,
  }).map((item) => ({
    description:
      PAGE_SEARCH_DETAILS[item.pageId]?.description ??
      `${item.group} · ${item.label}`,
    group: item.group,
    href: getSettingsLandingPath(item.pageId),
    id: item.pageId,
    keywords: uniqueKeywords([
      item.label,
      item.group,
      scope,
      ...(PAGE_SEARCH_DETAILS[item.pageId]?.keywords ?? []),
    ]),
    label: item.label,
    scope,
  }));
}

export function buildSettingsSearchCatalog(
  options: SettingsSearchCatalogOptions,
): SettingsSearchItem[] {
  if (options.scope === SettingsSurface.PERSONAL) {
    const personalItems = itemsForScope(SettingsSurface.PERSONAL, options);
    return [
      ...personalItems.filter((item) => item.group === 'Account'),
      ...PERSONAL_SECTION_ITEMS,
      ...personalItems.filter((item) => item.group !== 'Account'),
    ];
  }

  return [
    ...itemsForScope(options.scope, options),
    ...(options.scope === SettingsSurface.BRAND ? BRAND_SECTION_ITEMS : []),
  ];
}

export function filterSettingsSearchCatalog(
  items: readonly SettingsSearchItem[],
  query: string,
): SettingsSearchItem[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(WHITESPACE_RUN_PATTERN)
    .filter((token) => token.length > 0);

  if (tokens.length === 0) {
    return [...items];
  }

  return items.filter((item) => {
    const haystack = [
      item.label,
      item.description,
      item.group,
      item.scope,
      SETTINGS_SURFACE_LABELS[item.scope],
      ...item.keywords,
    ]
      .join(' ')
      .toLowerCase();

    return tokens.every((token) => haystack.includes(token));
  });
}

export function resolveSettingsSearchHref(
  item: SettingsSearchItem,
  context: SettingsSearchHrefContext,
): string | null {
  if (item.scope === SettingsSurface.PERSONAL) {
    return item.href;
  }

  if (!context.orgSlug) {
    return null;
  }

  if (item.scope === SettingsSurface.ORGANIZATION) {
    return createOrganizationAppRoute(context.orgSlug, item.href);
  }

  if (!context.brandSlug) {
    return null;
  }

  return createBrandAppRoute(context.orgSlug, context.brandSlug, item.href);
}
