import type { SettingsSurface } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import {
  Bell,
  Blocks,
  BookText,
  Bot,
  Brain,
  BriefcaseBusiness,
  Cable,
  CalendarDays,
  Captions,
  ChartColumnIncreasing,
  CircleCheck,
  CircleQuestionMark,
  Coins,
  Copy,
  Cpu,
  CreditCard,
  Folder,
  Grip,
  HandHeart,
  IdCard,
  Key,
  Link,
  LockKeyhole,
  Palette,
  PlugZap,
  Settings,
  Smile,
  User,
  Users,
  UsersRound,
  Wallet,
  Webhook,
} from 'lucide-react';

// Brand settings resolve against the current brandSlug via the sidebar's
// `prefixHref`. Shared route constants cover paths used outside this menu.
/** Which settings context the sidebar is rendering. */
export type SettingsScope = SettingsSurface;

export interface SettingsMenuItem extends MenuItemConfig {
  /** The page's id in the Settings modal, for a page with no route (`href`). */
  modalPage?: string;
}

export interface BuildSettingsMenuItemsParams {
  /**
   * The current settings context, derived from the route. Each scope renders
   * ONLY its own pages — the sidebar never mixes scopes. Scope switching is
   * handled by the gear dropdown / org + brand switchers, not the sidebar.
   */
  scope: SettingsScope;
  /** SaaS or self-host EE — gates the organization Billing (subscription) entry. */
  isEnterprise?: boolean;
  /**
   * Genfeed Credits wallet / packs. Hide for pure local BYOK (desktop shell).
   * Defaults true so community self-host still reaches managed Cloud credits.
   */
  showCredits?: boolean;
  /** The Desktop app: adds the page for the workspace folder and local tools. */
  isDesktop?: boolean;
}

/**
 * Menu grouping rules (keep meaningful headers per scope):
 * - Never add a top-level "Settings" shell label — the route/scope already says that.
 * - Org: Organization (who/what) · AI (models, agent policies, memory) ·
 *   Connections (agents, providers, keys, webhooks) · Billing (money).
 * - Brand: Brand (public + identity) · Channels (accounts and how they
 *   publish) · Agent · Usage (cost attribution)
 * - Personal: Account (Personal, Notifications, Chat, Progress, Help, and
 *   Desktop in the Desktop app).
 *
 * Naming / paths (deliberate):
 * - Settings is a shell. Personal home is `/settings/personal`. Org home is
 *   `/:orgSlug/~/settings/general`. Brand home is `/:org/:brand/profile`.
 * - Org sidebar label is **General** (identity, language, generation and publishing defaults).
 * - Brand sidebar label is **Profile** (public brand identity).
 * - Org **Agents** is agent/automation governance (not legal ToS). Route is
 *   `/settings/agents` and keeps the existing slug.
 */

function buildPersonalMenuItems(isDesktop: boolean): SettingsMenuItem[] {
  const desktopItems: SettingsMenuItem[] = isDesktop
    ? [
        {
          group: 'Account',
          href: APP_ROUTES.SETTINGS.DESKTOP,
          hrefScope: 'personal',
          label: 'Desktop',
          outline: Folder,
          solid: Folder,
        },
      ]
    : [];

  return [
    {
      group: 'Account',
      href: APP_ROUTES.SETTINGS.PERSONAL,
      hrefScope: 'personal',
      isExactMatch: true,
      label: 'Personal',
      outline: User,
      solid: User,
    },
    {
      group: 'Account',
      href: APP_ROUTES.SETTINGS.NOTIFICATIONS,
      hrefScope: 'personal',
      label: 'Notifications',
      outline: Bell,
      solid: Bell,
    },
    {
      group: 'Account',
      href: APP_ROUTES.SETTINGS.PROGRESS,
      hrefScope: 'personal',
      label: 'Progress',
      outline: CircleCheck,
      solid: CircleCheck,
    },
    {
      group: 'Account',
      href: APP_ROUTES.SETTINGS.HELP,
      hrefScope: 'personal',
      label: 'Help',
      outline: CircleQuestionMark,
      solid: CircleQuestionMark,
    },
    ...desktopItems,
    {
      group: 'Account',
      href: APP_ROUTES.SETTINGS.ABOUT,
      hrefScope: 'personal',
      label: 'About',
      outline: Smile,
      solid: Smile,
    },
  ];
}

function buildOrganizationMenuItems(
  isEnterprise: boolean,
  showCredits: boolean,
): SettingsMenuItem[] {
  return [
    {
      group: 'Organization',
      href: APP_ROUTES.SETTINGS.GENERAL,
      hrefScope: 'organization',
      isExactMatch: true,
      label: 'General',
      outline: Settings,
      solid: Settings,
    },
    {
      group: 'Organization',
      href: APP_ROUTES.SETTINGS.MODULES,
      hrefScope: 'organization',
      label: 'Modules',
      outline: Grip,
      solid: Grip,
    },
    {
      group: 'Organization',
      href: APP_ROUTES.SETTINGS.MEMBERS,
      hrefScope: 'organization',
      label: 'Members',
      outline: Users,
      solid: Users,
    },
    {
      // Hub to the all-brands list; each brand's own settings open in brand scope.
      group: 'Organization',
      href: APP_ROUTES.SETTINGS.BRANDS,
      hrefScope: 'organization',
      label: 'Brands',
      outline: BriefcaseBusiness,
      solid: BriefcaseBusiness,
    },
    {
      // Org model catalog + defaults for the studio prompt bar.
      group: 'AI',
      href: APP_ROUTES.SETTINGS.MODELS,
      hrefScope: 'organization',
      label: 'Models',
      outline: Cpu,
      solid: Cpu,
    },
    {
      // Org agent/automation defaults (reply style, autonomy, credit caps).
      group: 'AI',
      href: APP_ROUTES.SETTINGS.AGENTS,
      hrefScope: 'organization',
      label: 'Agent policies',
      outline: LockKeyhole,
      solid: LockKeyhole,
    },
    ...(isEnterprise
      ? [
          {
            group: 'AI',
            href: APP_ROUTES.SETTINGS.MEMORY,
            hrefScope: 'organization' as const,
            label: 'Memory',
            outline: Brain,
            solid: Brain,
          },
        ]
      : []),
    {
      group: 'Connections',
      hrefScope: 'organization',
      label: 'Agent connections',
      modalPage: 'agent-connections',
      outline: Cable,
      solid: Cable,
    },
    {
      group: 'Connections',
      hrefScope: 'organization',
      label: 'Integrations',
      modalPage: 'integrations',
      outline: PlugZap,
      solid: PlugZap,
    },
    {
      group: 'Connections',
      hrefScope: 'organization',
      label: 'API keys',
      modalPage: 'api-keys',
      outline: Key,
      solid: Key,
    },
    {
      group: 'Connections',
      hrefScope: 'organization',
      label: 'Webhooks',
      modalPage: 'webhooks',
      outline: Webhook,
      solid: Webhook,
    },
    // Billing is a sidebar group header only — pages live under it.
    ...(showCredits
      ? [
          {
            group: 'Billing',
            href: APP_ROUTES.SETTINGS.CREDITS,
            hrefScope: 'organization' as const,
            label: 'Credits',
            outline: Wallet,
            solid: Wallet,
          },
        ]
      : []),
    ...(isEnterprise
      ? [
          {
            group: 'Billing',
            href: APP_ROUTES.SETTINGS.SUBSCRIPTION,
            hrefScope: 'organization' as const,
            label: 'Subscription',
            outline: CreditCard,
            solid: CreditCard,
          },
          {
            group: 'Billing',
            href: APP_ROUTES.SETTINGS.REFERRALS,
            hrefScope: 'organization' as const,
            label: 'Affiliates',
            outline: HandHeart,
            solid: HandHeart,
          },
          {
            group: 'Billing',
            href: APP_ROUTES.SETTINGS.EARNINGS,
            hrefScope: 'organization' as const,
            label: 'Earnings',
            outline: Coins,
            solid: Coins,
          },
        ]
      : []),
    {
      group: 'Billing',
      href: APP_ROUTES.SETTINGS.USAGE,
      hrefScope: 'organization',
      label: 'Usage',
      outline: ChartColumnIncreasing,
      solid: ChartColumnIncreasing,
    },
  ];
}

function buildBrandMenuItems(): SettingsMenuItem[] {
  return [
    {
      group: 'Brand',
      href: APP_ROUTES.SETTINGS.PROFILE,
      hrefScope: 'brand',
      label: 'Profile',
      outline: IdCard,
      solid: IdCard,
      isExactMatch: true,
    },
    {
      group: 'Brand',
      href: APP_ROUTES.SETTINGS.LINKS,
      hrefScope: 'brand',
      label: 'Links',
      outline: Link,
      solid: Link,
    },
    {
      group: 'Brand',
      href: APP_ROUTES.SETTINGS.BRAND_KIT,
      hrefScope: 'brand',
      label: 'Brand Kit',
      outline: Palette,
      solid: Palette,
    },
    {
      group: 'Brand',
      href: APP_ROUTES.SETTINGS.KNOWLEDGE,
      hrefScope: 'brand',
      label: 'Knowledge',
      outline: BookText,
      solid: BookText,
    },
    {
      group: 'Channels',
      hrefScope: 'brand',
      label: 'Accounts',
      modalPage: 'accounts',
      outline: UsersRound,
      solid: UsersRound,
    },
    {
      group: 'Channels',
      href: APP_ROUTES.SETTINGS.PUBLISHING,
      hrefScope: 'brand',
      label: 'Publishing',
      outline: CalendarDays,
      solid: CalendarDays,
    },
    {
      group: 'Channels',
      href: APP_ROUTES.SETTINGS.POSTING_SETS,
      hrefScope: 'brand',
      label: 'Posting sets',
      outline: Copy,
      solid: Copy,
    },
    {
      group: 'Channels',
      href: APP_ROUTES.SETTINGS.RSS_SOURCES,
      hrefScope: 'brand',
      label: 'RSS sources',
      outline: Captions,
      solid: Captions,
    },
    {
      group: 'Agent',
      href: APP_ROUTES.SETTINGS.AGENT,
      hrefScope: 'brand',
      label: 'Agent settings',
      outline: Bot,
      solid: Bot,
    },
    {
      group: 'Agent',
      href: APP_ROUTES.SETTINGS.SKILLS,
      hrefScope: 'brand',
      label: 'Skills',
      outline: Blocks,
      solid: Blocks,
    },
    {
      group: 'Usage',
      href: APP_ROUTES.SETTINGS.USAGE,
      hrefScope: 'brand',
      label: 'Usage',
      outline: ChartColumnIncreasing,
      solid: ChartColumnIncreasing,
    },
  ];
}

/**
 * Sidebar group headers collapse when the group's first item carries
 * `isCollapsible`. A scope with a single group has nothing to fold away.
 */
function withCollapsibleGroups(items: SettingsMenuItem[]): SettingsMenuItem[] {
  const groups = new Set(items.map((item) => item.group));
  if (groups.size < 2) return items;
  const seen = new Set<string | undefined>();
  return items.map((item) => {
    if (seen.has(item.group)) return item;
    seen.add(item.group);
    return { ...item, isCollapsible: true };
  });
}

/**
 * Builds the Settings sidebar menu for a single scope. The sidebar is
 * scope-specific: brand → brand pages, org → org pages, personal → personal.
 * Scope switching is the gear dropdown / org + brand switchers, not this list.
 */
export function buildSettingsMenuItems({
  scope,
  isEnterprise = false,
  showCredits = true,
  isDesktop = false,
}: BuildSettingsMenuItemsParams): SettingsMenuItem[] {
  if (scope === 'brand') {
    return withCollapsibleGroups(buildBrandMenuItems());
  }

  if (scope === 'organization') {
    return withCollapsibleGroups(
      buildOrganizationMenuItems(isEnterprise, showCredits),
    );
  }

  return buildPersonalMenuItems(isDesktop);
}
