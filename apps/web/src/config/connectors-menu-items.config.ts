import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import { Bot, Key, PlugZap, Share2, Webhook } from 'lucide-react';

/**
 * What a workspace connects: one row per section. The agents are not rows
 * here; the Agents page lists them in its own column with a search field.
 *
 * Every section but Socials opens at both `/:org/~/connectors/*` and
 * `/:org/:brand/connectors/*`, so `hrefScope` stays unset and navigation keeps
 * the scope the page was opened in. Socials is a brand's own accounts, so it
 * is brand scope only and its row appears only when a brand is in the URL.
 */
export const CONNECTORS_MENU_ITEMS: MenuItemConfig[] = [
  {
    group: '',
    href: APP_ROUTES.CONNECTORS.SOCIALS,
    hrefScope: 'brand',
    label: 'Socials',
    matchPaths: [APP_ROUTES.CONNECTORS.SOCIALS],
    outline: Share2,
    solid: Share2,
  },
  {
    group: '',
    href: APP_ROUTES.CONNECTORS.AGENTS,
    label: 'Agents',
    matchPaths: [APP_ROUTES.CONNECTORS.ROOT, APP_ROUTES.CONNECTORS.AGENTS],
    outline: Bot,
    solid: Bot,
  },
  {
    group: '',
    href: APP_ROUTES.CONNECTORS.PROVIDERS,
    label: 'Provider keys',
    matchPaths: [APP_ROUTES.CONNECTORS.PROVIDERS],
    outline: PlugZap,
    solid: PlugZap,
  },
  {
    group: '',
    href: APP_ROUTES.CONNECTORS.API_KEYS,
    label: 'Genfeed API keys',
    matchPaths: [APP_ROUTES.CONNECTORS.API_KEYS],
    outline: Key,
    solid: Key,
  },
  {
    group: '',
    href: APP_ROUTES.CONNECTORS.WEBHOOKS,
    label: 'Webhooks',
    matchPaths: [APP_ROUTES.CONNECTORS.WEBHOOKS],
    outline: Webhook,
    solid: Webhook,
  },
];
