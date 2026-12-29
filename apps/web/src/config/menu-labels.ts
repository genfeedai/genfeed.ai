import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';

/**
 * Catalog keys (`common.menu.*`) for the sidebar menus. The menu configs keep
 * English labels because routes, search, dynamic items and tests read them;
 * the sidebar shows the viewer's language through this table once the menus
 * are built. A label with no key (an account name, an admin page) stays as written.
 */
const MENU_LABEL_KEYS: Readonly<Record<string, string>> = {
  Overview: 'overview',
  Discovery: 'discovery',
  Editor: 'editor',
  Library: 'library',
  Messages: 'messages',
  Workspace: 'workspace',
  Inbox: 'inbox',
  Tasks: 'tasks',
  Activity: 'activity',
  Accounts: 'accounts',
  Brands: 'brands',
  Breakouts: 'breakouts',
  Hooks: 'hooks',
  Insights: 'insights',
  Newsletter: 'newsletter',
  Issues: 'issues',
  Write: 'write',
  Subscribers: 'subscribers',
  'Short links': 'shortLinks',
  Outliers: 'outliers',
  'Performance Lab': 'performanceLab',
  Posts: 'posts',
  Streaks: 'streaks',
  Intelligence: 'intelligence',
  Agents: 'agents',
  'Agent policies': 'agentPolicies',
  'Agent connections': 'agentConnections',
  Agent: 'agent',
  Programs: 'programs',
  Runs: 'runs',
  Scheduled: 'scheduled',
  Workflows: 'workflows',
  'API keys': 'apiKeys',
  Integrations: 'integrations',
  Webhooks: 'webhooks',
  Ads: 'ads',
  Feed: 'feed',
  'For you': 'forYou',
  News: 'news',
  Trends: 'trends',
  Assets: 'assets',
  Imported: 'imported',
  Prompts: 'prompts',
  References: 'references',
  Analytics: 'analytics',
  Approvals: 'approvals',
  Calendar: 'calendar',
  Campaigns: 'campaigns',
  Creatives: 'creatives',
  Recommendations: 'recommendations',
  Affiliates: 'affiliates',
  'Content rules': 'contentRules',
  Context: 'context',
  Defaults: 'defaults',
  Generations: 'generations',
  Learning: 'learning',
  Receipts: 'receipts',
  'Workflow runs': 'workflowRuns',
  'Brand Kit': 'brandKit',
  Credits: 'credits',
  Earnings: 'earnings',
  General: 'general',
  Knowledge: 'knowledge',
  Links: 'links',
  Members: 'members',
  Memory: 'memory',
  Models: 'models',
  Apps: 'apps',
  'Posting sets': 'postingSets',
  Profile: 'profile',
  Publishing: 'publishing',
  Skills: 'skills',
  Subscription: 'subscription',
  Usage: 'usage',
  Automation: 'automation',
  Billing: 'billing',
  AI: 'ai',
  Channels: 'channels',
  Connections: 'connections',
  Organization: 'organization',
  Account: 'account',
  Personal: 'personal',
  Notifications: 'notifications',
  Progress: 'progress',
  Help: 'help',
  Desktop: 'desktop',
  About: 'about',
  Brand: 'brandGroup',
};

export function translateMenuLabel(
  label: string,
  translate: (key: string) => string,
): string {
  const key = MENU_LABEL_KEYS[label];

  return key ? translate(key) : label;
}

export function translateMenuItems(
  items: readonly MenuItemConfig[],
  translate: (key: string) => string,
): MenuItemConfig[] {
  return items.map((item) => ({
    ...item,
    group: item.group ? translateMenuLabel(item.group, translate) : item.group,
    label: translateMenuLabel(item.label, translate),
  }));
}
