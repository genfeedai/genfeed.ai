import type { SettingsSurface } from '@genfeedai/contracts';
import type { SettingsModalPageId } from '@genfeedai/contracts/constants';
import {
  Bell,
  Blocks,
  BookText,
  Bot,
  Brain,
  BriefcaseBusiness,
  Cable,
  CalendarDays,
  ChartColumnIncreasing,
  CircleCheck,
  CircleQuestionMark,
  Coins,
  Copy,
  Cpu,
  CreditCard,
  Folder,
  GraduationCap,
  Grip,
  HandHeart,
  IdCard,
  Key,
  Layers,
  Link,
  ListChecks,
  LockKeyhole,
  type LucideIcon,
  Palette,
  PlugZap,
  ReceiptText,
  Settings,
  Smile,
  Sparkles,
  User,
  Users,
  UsersRound,
  Wallet,
  Webhook,
  Workflow,
} from 'lucide-react';

export interface SettingsMenuItem {
  group: string;
  label: string;
  outline: LucideIcon;
  /** The page of the Settings window the entry opens. */
  pageId: SettingsModalPageId;
}

export interface BuildSettingsMenuItemsParams {
  /** The menu lists one scope's pages and never mixes them. */
  scope: SettingsSurface;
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
 *   Connections (agents, providers, keys, webhooks) · Billing (money) ·
 *   Usage (what the credits went to).
 * - Brand: Brand (public + identity + content rules) · Channels (accounts and
 *   how they publish) · Agent · Usage.
 * - Every page has its own entry: a page never holds a second row of tabs.
 * - Personal: Account (Personal, Notifications, Chat, Progress, Help, and
 *   Desktop in the Desktop app).
 *
 * Naming (deliberate):
 * - The organization's home is **General** (identity, language, generation and publishing defaults).
 * - The brand's home is **Profile** (public brand identity).
 * - Org **Agents** is agent/automation governance (not legal ToS).
 */

function buildPersonalMenuItems(isDesktop: boolean): SettingsMenuItem[] {
  const desktopItems: SettingsMenuItem[] = isDesktop
    ? [
        {
          group: 'Account',
          pageId: 'personal/desktop',
          label: 'Desktop',
          outline: Folder,
        },
      ]
    : [];

  return [
    {
      group: 'Account',
      pageId: 'personal/personal',
      label: 'Personal',
      outline: User,
    },
    {
      group: 'Account',
      pageId: 'personal/notifications',
      label: 'Notifications',
      outline: Bell,
    },
    {
      group: 'Account',
      pageId: 'personal/progress',
      label: 'Progress',
      outline: CircleCheck,
    },
    {
      group: 'Account',
      pageId: 'personal/help',
      label: 'Help',
      outline: CircleQuestionMark,
    },
    ...desktopItems,
    {
      group: 'Account',
      pageId: 'personal/about',
      label: 'About',
      outline: Smile,
    },
  ];
}

/**
 * The Settings modal's Apps page. Only its "All organizations" view lists it:
 * one organization manages its apps on the Apps page.
 */
export const ALL_ORGANIZATIONS_APPS_MENU_ITEM: SettingsMenuItem = {
  group: 'Organization',
  label: 'Apps',
  outline: Grip,
  pageId: 'organization/modules',
};

function buildOrganizationMenuItems(
  isEnterprise: boolean,
  showCredits: boolean,
): SettingsMenuItem[] {
  return [
    {
      group: 'Organization',
      pageId: 'organization/general',
      label: 'General',
      outline: Settings,
    },
    {
      group: 'Organization',
      pageId: 'organization/members',
      label: 'Members',
      outline: Users,
    },
    {
      // Hub to the all-brands list; each brand's own settings open in brand scope.
      group: 'Organization',
      pageId: 'organization/brands',
      label: 'Brands',
      outline: BriefcaseBusiness,
    },
    {
      // Org model catalog + defaults for the studio prompt bar.
      group: 'AI',
      pageId: 'organization/models',
      label: 'Models',
      outline: Cpu,
    },
    {
      // Org agent/automation defaults (reply style, autonomy, credit caps).
      group: 'AI',
      pageId: 'organization/agents',
      label: 'Agent policies',
      outline: LockKeyhole,
    },
    ...(isEnterprise
      ? [
          {
            group: 'AI',
            pageId: 'organization/memory' as const,
            label: 'Memory',
            outline: Brain,
          },
        ]
      : []),
    {
      group: 'Connections',
      label: 'Agent connections',
      pageId: 'organization/agent-connections',
      outline: Cable,
    },
    {
      group: 'Connections',
      label: 'Integrations',
      pageId: 'organization/integrations',
      outline: PlugZap,
    },
    {
      group: 'Connections',
      label: 'API keys',
      pageId: 'organization/api-keys',
      outline: Key,
    },
    {
      group: 'Connections',
      label: 'Webhooks',
      pageId: 'organization/webhooks',
      outline: Webhook,
    },
    // Billing is a group header only — pages live under it.
    ...(showCredits
      ? [
          {
            group: 'Billing',
            pageId: 'organization/credits' as const,
            label: 'Credits',
            outline: Wallet,
          },
        ]
      : []),
    ...(isEnterprise
      ? [
          {
            group: 'Billing',
            pageId: 'organization/subscription' as const,
            label: 'Subscription',
            outline: CreditCard,
          },
          {
            group: 'Billing',
            pageId: 'organization/referrals' as const,
            label: 'Affiliates',
            outline: HandHeart,
          },
          {
            group: 'Billing',
            pageId: 'organization/earnings' as const,
            label: 'Earnings',
            outline: Coins,
          },
        ]
      : []),
    {
      group: 'Usage',
      pageId: 'organization/usage',
      label: 'Overview',
      outline: ChartColumnIncreasing,
    },
    {
      group: 'Usage',
      pageId: 'organization/usage/generations',
      label: 'Generations',
      outline: Sparkles,
    },
    {
      group: 'Usage',
      pageId: 'organization/usage/workflow-runs',
      label: 'Workflow runs',
      outline: Workflow,
    },
  ];
}

function buildBrandMenuItems(): SettingsMenuItem[] {
  return [
    {
      group: 'Brand',
      pageId: 'brand/profile',
      label: 'Profile',
      outline: IdCard,
    },
    {
      group: 'Brand',
      pageId: 'brand/links',
      label: 'Links',
      outline: Link,
    },
    {
      group: 'Brand',
      pageId: 'brand/brand-kit',
      label: 'Brand Kit',
      outline: Palette,
    },
    {
      group: 'Brand',
      pageId: 'brand/content-rules',
      label: 'Content rules',
      outline: ListChecks,
    },
    {
      group: 'Brand',
      pageId: 'brand/knowledge',
      label: 'Knowledge',
      outline: BookText,
    },
    {
      group: 'Channels',
      label: 'Accounts',
      pageId: 'brand/accounts',
      outline: UsersRound,
    },
    {
      group: 'Channels',
      pageId: 'brand/publishing',
      label: 'Publishing',
      outline: CalendarDays,
    },
    {
      group: 'Channels',
      pageId: 'brand/posting-sets',
      label: 'Posting sets',
      outline: Copy,
    },
    {
      group: 'Agent',
      pageId: 'brand/agent',
      label: 'Defaults',
      outline: Bot,
    },
    {
      group: 'Agent',
      pageId: 'brand/agent/context',
      label: 'Context',
      outline: Layers,
    },
    {
      group: 'Agent',
      pageId: 'brand/agent/learning',
      label: 'Learning',
      outline: GraduationCap,
    },
    {
      group: 'Agent',
      pageId: 'brand/agent/receipts',
      label: 'Receipts',
      outline: ReceiptText,
    },
    {
      group: 'Agent',
      pageId: 'brand/skills',
      label: 'Skills',
      outline: Blocks,
    },
    {
      group: 'Usage',
      pageId: 'brand/usage',
      label: 'Overview',
      outline: ChartColumnIncreasing,
    },
    {
      group: 'Usage',
      pageId: 'brand/usage/generations',
      label: 'Generations',
      outline: Sparkles,
    },
    {
      group: 'Usage',
      pageId: 'brand/usage/workflow-runs',
      label: 'Workflow runs',
      outline: Workflow,
    },
  ];
}

/** The Settings window's menu for one scope. */
export function buildSettingsMenuItems({
  scope,
  isEnterprise = false,
  showCredits = true,
  isDesktop = false,
}: BuildSettingsMenuItemsParams): SettingsMenuItem[] {
  if (scope === 'brand') {
    return buildBrandMenuItems();
  }

  if (scope === 'organization') {
    return buildOrganizationMenuItems(isEnterprise, showCredits);
  }

  return buildPersonalMenuItems(isDesktop);
}
