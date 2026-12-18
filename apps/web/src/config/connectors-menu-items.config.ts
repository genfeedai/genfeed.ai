import type { ConnectorsModalSection } from '@genfeedai/contracts/constants';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import { Bot, Key, PlugZap, Share2, Webhook } from 'lucide-react';

/** A row of the Connectors modal menu: it opens `section`, never a page. */
export interface ConnectorsMenuItem extends MenuItemConfig {
  section: ConnectorsModalSection;
}

/**
 * What a workspace connects: one row per section of the Connectors modal. The
 * agents are not rows here; the Agents section lists them in its own column
 * with a search field.
 *
 * Socials is a brand's own accounts, so it is brand scope only and its row
 * appears only when a brand is in the URL. Every other section is per
 * organization.
 */
export const CONNECTORS_MENU_ITEMS: ConnectorsMenuItem[] = [
  {
    group: '',
    hrefScope: 'brand',
    label: 'Socials',
    outline: Share2,
    section: 'socials',
    solid: Share2,
  },
  {
    group: '',
    label: 'Agent connections',
    outline: Bot,
    section: 'agents',
    solid: Bot,
  },
  {
    group: '',
    label: 'Integrations',
    outline: PlugZap,
    section: 'providers',
    solid: PlugZap,
  },
  {
    group: '',
    label: 'API keys',
    outline: Key,
    section: 'api-keys',
    solid: Key,
  },
  {
    group: '',
    label: 'Webhooks',
    outline: Webhook,
    section: 'webhooks',
    solid: Webhook,
  },
];
