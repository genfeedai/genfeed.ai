import type {
  RouteManifest,
  RouteManifestAdminCategory,
  RouteManifestAdminPage,
  RouteManifestApp,
  RouteManifestGroup,
} from '../interfaces/ui/route-manifest.interface';
import { DISCOVERY_TOPICS_HREF } from './routes.constant';

/**
 * The route manifest: the one place a product route is declared. The workspace
 * shell inventory and breadcrumbs, the app rail, the Admin sidebar, the page
 * help catalog, the agent-output layout and the bare-root redirects in
 * `next.config.ts` all derive from it, so a route cannot be present in one
 * registry and missing from another.
 *
 * Adding a route is one entry here plus its page. `APP_ROUTES` only needs the
 * path when other code links to it. Route renames are hard cuts: delete the
 * old entry, never alias it.
 */

/**
 * Product apps on the rail, in rail order: Agent first (the default home),
 * then the dashboard (Workspace, Trends, Library, Publishing, Analytics),
 * then Messages and the secondary apps a member opens from the launcher.
 */
export const ROUTE_MANIFEST_APPS: readonly RouteManifestApp[] = [
  {
    rootPath: '/agent',
    flag: 'agent',
    group: 'daily',
    homePath: '/agent',
    id: 'agent',
    isBrandAware: true,
  },
  {
    rootPath: '/workspace',
    extraActivePathRoots: ['/overview'],
    bareRootRedirect: '/workspace/overview',
    group: 'daily',
    homePath: '/workspace/overview',
    id: 'workspace',
  },
  {
    rootPath: '/discovery',
    flag: 'discovery',
    group: 'daily',
    homePath: '/discovery/feed',
    id: 'discovery',
    organizationModule: 'discovery',
  },
  {
    rootPath: '/library',
    bareRootRedirect: '/library/overview',
    flag: 'library',
    group: 'daily',
    homePath: '/library/assets',
    id: 'library',
  },
  {
    rootPath: '/publishing',
    bareRootRedirect: '/publishing/overview',
    flag: 'publishing',
    group: 'daily',
    homePath: '/publishing/overview',
    id: 'publishing',
    organizationModule: 'publishing',
  },
  {
    rootPath: '/analytics',
    bareRootRedirect: '/analytics/overview',
    flag: 'analytics',
    group: 'daily',
    homePath: '/analytics/overview',
    id: 'analytics',
    organizationModule: 'analytics',
  },
  {
    rootPath: '/messages',
    flag: 'messages',
    group: 'daily',
    homePath: '/messages',
    id: 'messages',
    organizationModule: 'messages',
  },
  // Studio apps need a brand. Their org routes pick the member's last-used
  // brand, or hand one-off generation to Agent when there is none.
  {
    rootPath: '/playground',
    flag: 'studio',
    group: 'app',
    homePath: '/playground',
    id: 'playground',
    isBrandAware: true,
    organizationModule: 'playground',
  },
  {
    rootPath: '/newsletter',
    bareRootRedirect: '/newsletter/issues',
    flag: 'publishing',
    group: 'app',
    homePath: '/newsletter/issues',
    id: 'newsletter',
    isBrandAware: true,
    organizationModule: 'publishing',
  },
  {
    rootPath: '/storyboard',
    flag: 'storyboard',
    group: 'app',
    homePath: '/storyboard',
    id: 'storyboard',
    isBrandAware: true,
    organizationModule: 'storyboard',
  },
  {
    rootPath: '/turbo',
    flag: 'turbo',
    group: 'app',
    homePath: '/turbo',
    id: 'turbo',
    isBrandAware: true,
    organizationModule: 'turbo',
  },
  {
    rootPath: '/motion',
    flag: 'motion',
    group: 'app',
    homePath: '/motion',
    id: 'motion',
    isBrandAware: true,
    organizationModule: 'motion',
  },
  {
    rootPath: '/clipper',
    flag: 'clipper',
    group: 'app',
    homePath: '/clipper',
    id: 'clipper',
    isBrandAware: true,
    organizationModule: 'clipper',
  },
  {
    rootPath: '/editor',
    flag: 'editor',
    group: 'app',
    homePath: '/editor',
    id: 'editor',
    isBrandAware: true,
    organizationModule: 'editor',
  },
  {
    rootPath: '/automation',
    bareRootRedirect: '/automation/overview',
    flag: 'automation',
    group: 'app',
    homePath: '/automation/overview',
    id: 'automation',
    organizationModule: 'automation',
  },
  {
    rootPath: '/ads',
    bareRootRedirect: '/ads/overview',
    flag: 'ads',
    group: 'app',
    homePath: '/ads/overview',
    id: 'ads',
    organizationModule: 'ads',
  },
];

/**
 * Admin rail icons. Each rail owns one URL segment, `/admin/<rail>`, and every
 * page of the rail lives under it, so a page's rail is a prefix match.
 */
export const ROUTE_MANIFEST_ADMIN_CATEGORIES: readonly RouteManifestAdminCategory[] =
  [
    {
      activePathRoots: ['/admin', '/admin/overview'],
      homePath: '/admin/overview',
      id: 'admin-overview',
      labelKey: 'adminOverview',
    },
    {
      activePathRoots: ['/admin/customers'],
      homePath: '/admin/customers/organizations',
      id: 'admin-customers',
      labelKey: 'adminCustomers',
    },
    {
      activePathRoots: ['/admin/content'],
      homePath: '/admin/content/posts',
      id: 'admin-content',
      labelKey: 'adminContent',
    },
    {
      activePathRoots: ['/admin/automation'],
      homePath: '/admin/automation/models',
      id: 'admin-automation',
      labelKey: 'adminAutomation',
    },
    {
      activePathRoots: ['/admin/economics'],
      homePath: '/admin/economics/overview',
      id: 'admin-economics',
      labelKey: 'adminEconomics',
    },
    {
      activePathRoots: ['/admin/platform'],
      homePath: '/admin/platform/billing',
      id: 'admin-platform',
      labelKey: 'adminPlatform',
    },
  ];

/**
 * Admin pages, in sidebar order. `menu` puts a page in the sidebar under its
 * category and group; `subpaths` are its detail pages.
 */
export const ROUTE_MANIFEST_ADMIN_PAGES: readonly RouteManifestAdminPage[] = [
  {
    path: '/admin/overview',
    menu: {
      id: 'overview',
      label: 'Overview',
      category: 'admin-overview',
      matchPaths: ['/admin', '/admin/overview'],
      isExactMatch: true,
    },
  },
  {
    path: '/admin/overview/analytics',
    productClass: 'visual-data',
    menu: { id: 'analytics', label: 'Analytics', category: 'admin-overview' },
  },
  {
    path: '/admin/overview/business',
    productClass: 'visual-data',
    menu: { id: 'business', label: 'Business', category: 'admin-overview' },
  },
  {
    path: '/admin/overview/activities',
    menu: { id: 'activities', label: 'Activities', category: 'admin-overview' },
  },
  {
    path: '/admin/customers/organizations',
    subpaths: [
      {
        path: '/admin/customers/organizations/:id',
        title: 'Organization Details',
      },
      {
        path: '/admin/customers/organizations/:id/community',
        title: 'Organization Community',
      },
      {
        path: '/admin/customers/organizations/:id/learning',
        title: 'Organization Learning',
      },
      {
        path: '/admin/customers/organizations/:id/library',
        title: 'Organization Library',
      },
      {
        path: '/admin/customers/organizations/:id/settings',
        title: 'Organization Settings',
      },
      {
        path: '/admin/customers/organizations/:id/spending',
        title: 'Organization Spending',
      },
    ],
    menu: {
      id: 'organizations',
      label: 'Organizations',
      category: 'admin-customers',
      group: 'Accounts',
    },
  },
  {
    path: '/admin/customers/brands',
    productClass: 'visual-data',
    subpaths: [
      {
        path: '/admin/customers/brands/:id',
        title: 'Brand Details',
        parent: { label: 'Brands', href: '/admin/customers/brands' },
      },
      {
        path: '/admin/customers/brands/:id/platforms/:platform',
        title: ':platform',
        parent: { label: 'Brand Details', href: '/admin/customers/brands/:id' },
      },
    ],
    menu: {
      id: 'brands',
      label: 'Brands',
      category: 'admin-customers',
      group: 'Accounts',
    },
  },
  {
    path: '/admin/customers/users',
    subpaths: [{ path: '/admin/customers/users/:id', title: 'User' }],
    menu: {
      id: 'users',
      label: 'Users',
      category: 'admin-customers',
      group: 'Accounts',
    },
  },
  {
    path: '/admin/customers/subscriptions',
    menu: {
      id: 'subscriptions',
      label: 'Subscriptions',
      category: 'admin-customers',
      group: 'Plans',
    },
  },
  {
    path: '/admin/customers/affiliate-rewards',
    menu: {
      id: 'affiliate-rewards',
      label: 'Affiliate Rewards',
      category: 'admin-customers',
      group: 'Plans',
    },
  },
  {
    path: '/admin/content/posts',
    subpaths: [{ path: '/admin/content/posts/:id', title: 'Post' }],
    menu: {
      id: 'posts',
      label: 'Posts',
      category: 'admin-content',
      group: 'Library',
    },
  },
  {
    path: '/admin/content/generations',
    menu: {
      id: 'generations',
      label: 'Generations',
      category: 'admin-content',
      group: 'Library',
    },
  },
  {
    path: '/admin/content/ingredients',
    subpaths: [{ path: '/admin/content/ingredients/:id', title: 'Ingredient' }],
    menu: {
      id: 'ingredients',
      label: 'Ingredients',
      category: 'admin-content',
      group: 'Library',
    },
  },
  {
    path: '/admin/content/folders',
    menu: {
      id: 'folders',
      label: 'Folders',
      category: 'admin-content',
      group: 'Library',
    },
  },
  {
    path: '/admin/content/templates',
    subpaths: [{ path: '/admin/content/templates/:id', title: 'Template' }],
    menu: {
      id: 'templates',
      label: 'Templates',
      category: 'admin-content',
      group: 'Catalog',
    },
  },
  {
    path: '/admin/content/presets',
    menu: {
      id: 'presets',
      label: 'Presets',
      category: 'admin-content',
      group: 'Catalog',
    },
  },
  {
    path: '/admin/content/elements/blacklists',
    subpaths: [
      '/admin/content/elements/camera-movements',
      '/admin/content/elements/cameras',
      '/admin/content/elements/lenses',
      '/admin/content/elements/lightings',
      '/admin/content/elements/moods',
      '/admin/content/elements/scenes',
      '/admin/content/elements/sounds',
      '/admin/content/elements/styles',
    ],
    menu: {
      id: 'elements',
      label: 'Elements',
      category: 'admin-content',
      group: 'Catalog',
      matchPaths: ['/admin/content/elements'],
    },
  },
  {
    path: '/admin/content/font-families',
    menu: {
      id: 'font-families',
      label: 'Font Families',
      category: 'admin-content',
      group: 'Catalog',
    },
  },
  {
    path: '/admin/content/voice-library',
    menu: {
      id: 'voice-library',
      label: 'Voice Library',
      category: 'admin-content',
      group: 'Catalog',
    },
  },
  {
    path: '/admin/content/tags',
    menu: {
      id: 'tags',
      label: 'Tags',
      category: 'admin-content',
      group: 'Catalog',
    },
  },
  {
    path: '/admin/automation/models',
    subpaths: [
      {
        path: '/admin/automation/models/:modelId',
        title: 'Model Details',
        parent: { label: 'Models', href: '/admin/automation/models' },
      },
    ],
    menu: {
      id: 'models',
      label: 'Models',
      category: 'admin-automation',
      group: 'Models',
    },
  },
  {
    path: '/admin/automation/trainings',
    subpaths: [
      { path: '/admin/automation/trainings/:id', title: 'Training Images' },
      {
        path: '/admin/automation/trainings/:id/sources',
        title: 'Training Sources',
      },
    ],
    menu: {
      id: 'trainings',
      label: 'Trainings',
      category: 'admin-automation',
      group: 'Models',
    },
  },
  {
    path: '/admin/automation/learning',
    menu: {
      id: 'learning',
      label: 'Learning',
      category: 'admin-automation',
      group: 'Models',
    },
  },
  {
    path: '/admin/automation/agents',
    menu: {
      id: 'agents',
      label: 'Agents',
      category: 'admin-automation',
      group: 'Agents',
    },
  },
  {
    path: '/admin/automation/bots',
    menu: {
      id: 'bots',
      label: 'Bots',
      category: 'admin-automation',
      group: 'Agents',
    },
  },
  {
    path: '/admin/automation/workflows',
    menu: {
      id: 'workflows',
      label: 'Workflows',
      category: 'admin-automation',
      group: 'Agents',
    },
  },
  {
    path: '/admin/automation/agent-failures',
    menu: {
      id: 'agent-failures',
      label: 'Agent Failures',
      category: 'admin-automation',
      group: 'Agents',
    },
  },
  {
    path: '/admin/economics/overview',
    menu: { id: 'summary', label: 'Summary', category: 'admin-economics' },
  },
  {
    path: '/admin/economics/revenue',
    menu: { id: 'revenue', label: 'Revenue', category: 'admin-economics' },
  },
  {
    path: '/admin/economics/costs',
    menu: { id: 'costs', label: 'Costs', category: 'admin-economics' },
  },
  {
    path: '/admin/economics/unit-economics',
    menu: {
      id: 'unit-economics',
      label: 'Unit Economics',
      category: 'admin-economics',
    },
  },
  {
    path: '/admin/platform/billing',
    menu: {
      id: 'billing',
      label: 'Billing',
      category: 'admin-platform',
      group: 'Settings',
    },
  },
  {
    path: '/admin/platform/ai',
    title: 'AI',
    menu: {
      id: 'ai',
      label: 'AI',
      category: 'admin-platform',
      group: 'Settings',
    },
  },
  {
    path: '/admin/platform/agent',
    menu: {
      id: 'agent',
      label: 'Agent',
      category: 'admin-platform',
      group: 'Settings',
    },
  },
  {
    path: '/admin/platform/media',
    menu: {
      id: 'media',
      label: 'Media',
      category: 'admin-platform',
      group: 'Settings',
    },
  },
  {
    path: '/admin/platform/providers',
    menu: {
      id: 'providers',
      label: 'Providers',
      category: 'admin-platform',
      group: 'Settings',
    },
  },
  {
    path: '/admin/platform/accounts',
    menu: {
      id: 'accounts',
      label: 'Accounts',
      category: 'admin-platform',
      group: 'Settings',
    },
  },
  {
    path: '/admin/platform/roles',
    menu: {
      id: 'roles',
      label: 'Roles',
      category: 'admin-platform',
      group: 'Access',
    },
  },
  {
    path: '/admin/platform/flags',
    menu: {
      id: 'flags',
      label: 'Flags',
      category: 'admin-platform',
      group: 'Access',
    },
  },
  {
    path: '/admin/platform/announcements',
    menu: {
      id: 'announcements',
      label: 'Announcements',
      category: 'admin-platform',
      group: 'Messaging',
    },
  },
  {
    path: '/admin/platform/system-emails',
    menu: {
      id: 'system-emails',
      label: 'System Emails',
      category: 'admin-platform',
      group: 'Messaging',
    },
  },
  {
    path: '/admin/platform/notifications',
    menu: {
      id: 'notifications',
      label: 'Notifications',
      category: 'admin-platform',
      group: 'Messaging',
    },
  },
  { path: '/admin', title: 'Overview' },
  { path: '/admin/customers' },
  { path: '/admin/content' },
  { path: '/admin/automation' },
  { path: '/admin/economics' },
  { path: '/admin/platform' },
];

/**
 * Brand, organization and personal pages, grouped by shared workspace-shell
 * contract. Order is registration order.
 */
export const ROUTE_MANIFEST_GROUPS: readonly RouteManifestGroup[] = [
  {
    scopes: ['personal'],
    surfaceKey: 'protected-bootstrap',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'management',
    fallback: '/',
    pages: [{ path: '/', title: 'Workspace' }],
  },
  {
    scopes: ['personal'],
    surfaceKey: 'creator-support-resolver',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'management',
    fallback: '/',
    pages: ['/support/:handle'],
  },
  {
    scopes: ['organization'],
    surfaceKey: 'connect-social',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'management',
    fallback: '/connect/social',
    pages: [{ path: '/connect/social', title: 'Social account' }],
  },
  {
    scopes: ['organization'],
    surfaceKey: 'creator-support',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'management',
    fallback: '/:orgSlug/~',
    pages: [{ path: '/support/:handle', title: 'Support a creator' }],
  },
  {
    scopes: ['organization'],
    surfaceKey: 'organization-overview',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/workspace/overview',
    switcherItems: ['workspace'],
    adapter: { key: 'organization-workspace-overview', status: 'embedded' },
    pages: [
      { path: '/workspace', title: 'Overview' },
      { path: '/workspace/overview', help: 'workspaceOverview' },
    ],
  },
  {
    scopes: ['organization'],
    surfaceKey: 'workspace',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/workspace/overview',
    switcherItems: ['workspace'],
    pages: [
      { path: '/workspace/inbox', help: 'workspaceInbox' },
      { path: '/workspace/activity', help: 'workspaceActivity' },
      { path: '/workspace/tasks', help: 'workspaceTasks' },
      {
        path: '/workspace/tasks/:id',
        title: 'Task',
        parent: { label: 'Tasks', href: '/workspace/tasks' },
      },
    ],
  },
  {
    scopes: ['organization'],
    surfaceKey: 'apps',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/apps',
    pages: ['/apps', { path: '/apps/organization', title: 'Apps' }],
  },
  {
    scopes: ['organization', 'brand'],
    surfaceKey: 'automation',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/automation',
    switcherItems: ['automation'],
    pages: [
      { path: '/automation', title: 'Overview' },
      {
        path: '/automation/agents/:agentId',
        scopes: ['brand'],
        title: 'Agent',
        parent: { label: 'Team', href: '/automation/agents' },
      },
      {
        path: '/automation/overview',
        scopes: ['brand'],
        help: 'automationOverview',
      },
      { path: '/automation/runs', scopes: ['brand'], help: 'automationRuns' },
      {
        path: '/automation/runs/:id',
        parent: { label: 'Runs', href: '/automation/runs' },
        rootHref: '/automation/overview',
        scopes: ['brand'],
        title: 'Run',
      },
      {
        path: '/automation/campaigns',
        scopes: ['brand'],
        title: 'Programs',
        help: 'automationPrograms',
      },
      {
        path: '/automation/campaigns/new',
        scopes: ['brand'],
        title: 'New Program',
      },
      {
        path: '/automation/campaigns/:id',
        scopes: ['brand'],
        title: 'Program',
        parent: { label: 'Programs', href: '/automation/campaigns' },
      },
      {
        path: '/automation/content-runs',
        scopes: ['brand'],
        help: 'automationContentRuns',
      },
      {
        path: '/automation/content-runs/:runId',
        scopes: ['brand'],
        title: 'Content Run',
        parent: { label: 'Content Runs', href: '/automation/content-runs' },
      },
      {
        path: '/automation/workflows',
        scopes: ['brand'],
        help: 'automationWorkflows',
      },
      {
        path: '/automation/workflows/templates',
        scopes: ['brand'],
        help: 'automationTemplates',
      },
    ],
  },
  {
    scopes: ['organization'],
    surfaceKey: 'organization-landing',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/workspace/overview',
    pages: ['/'],
  },
  {
    scopes: ['organization'],
    surfaceKey: 'analytics',
    mode: 'canvas',
    productClass: 'visual-data',
    telemetryClass: 'product',
    fallback: '/analytics',
    pages: [
      { path: '/analytics', title: 'Overview' },
      { path: '/analytics/overview', help: 'analyticsOverview' },
      { path: '/analytics/accounts', help: 'analyticsAccounts' },
      {
        path: '/analytics/accounts/:id',
        title: 'Account',
        parent: { label: 'Accounts', href: '/analytics/accounts' },
      },
      {
        path: '/analytics/links',
        help: 'analyticsLinks',
        title: 'Short links',
      },
      { path: '/analytics/outliers', help: 'analyticsOutliers' },
      { path: '/analytics/brands/:id', title: 'Brand Details' },
    ],
  },
  {
    scopes: ['organization', 'brand'],
    surfaceKey: 'messages',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/messages',
    switcherItems: ['messages'],
    adapterStatus: 'embedded',
    pages: [
      { path: '/messages', help: 'messagesInbox' },
      {
        path: '/messages/outreach',
        scopes: ['brand'],
        title: 'Outreach sequences',
        help: 'messagesOutreach',
      },
      {
        path: '/messages/outreach/new',
        scopes: ['brand'],
        title: 'New outreach sequence',
      },
      {
        path: '/messages/outreach/:id',
        scopes: ['brand'],
        title: 'Outreach sequence',
        parent: { label: 'Outreach sequences', href: '/messages/outreach' },
      },
      { path: '/messages/replies', scopes: ['brand'], help: 'messagesReplies' },
      {
        path: '/messages/reply-drip',
        scopes: ['brand'],
        title: 'Reply drip',
        help: 'messagesReplyDrip',
      },
    ],
  },
  {
    scopes: ['organization', 'brand'],
    surfaceKey: 'discovery',
    mode: 'canvas',
    productClass: 'visual-data',
    telemetryClass: 'product',
    fallback: '/discovery/feed',
    switcherItems: ['discovery'],
    adapterStatus: 'embedded',
    pages: [
      { path: '/discovery/feed', help: 'discoveryFeed', title: 'For you' },
      { path: '/discovery/trends', help: 'discoveryTrends' },
      { path: '/discovery/news', help: 'discoveryNews' },
      {
        path: '/discovery/news/feeds',
        scopes: ['brand'],
        title: 'RSS feeds',
        parent: { label: 'News', href: '/discovery/news' },
      },
      { path: '/discovery/ads', help: 'discoveryAds' },
      {
        path: '/discovery/trends/:id',
        scopes: ['brand'],
        title: 'Trend',
        parent: { label: 'Trends', href: DISCOVERY_TOPICS_HREF },
      },
    ],
  },
  {
    scopes: ['organization', 'brand'],
    surfaceKey: 'agent-conversation',
    mode: 'conversation',
    productClass: 'contextual-action',
    telemetryClass: 'agent',
    fallback: '/agent',
    switcherItems: ['agent'],
    pages: [
      { path: '/agent', title: 'New Conversation', isAgentOutput: true },
      { path: '/agent/new', title: 'New Conversation', isAgentOutput: true },
      { path: '/agent/threads', isAgentOutput: true },
      { path: '/agent/:id', title: 'Conversation', isAgentOutput: true },
    ],
  },
  {
    scopes: ['organization', 'brand'],
    surfaceKey: 'agent-journey',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'management',
    fallback: '/agent',
    pages: ['/agent/journey'],
  },
  {
    scopes: ['organization', 'brand'],
    surfaceKey: 'library',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/library',
    switcherItems: ['library'],
    pages: [
      { path: '/library', scopes: ['organization'], help: 'library' },
      { path: '/library/voices/record', title: 'Record your voice' },
      { path: '/library/:type', scopes: ['organization'], title: ':type' },
      {
        path: '/library',
        scopes: ['brand'],
        title: 'Overview',
        help: 'library',
      },
      { path: '/library/assets', scopes: ['brand'] },
      { path: '/library/imported', scopes: ['brand'] },
      { path: '/library/overview', scopes: ['brand'] },
      { path: '/library/references', scopes: ['brand'] },
      { path: '/library/trash', scopes: ['brand'], help: 'libraryTrash' },
      {
        path: '/library/avatars/twin',
        scopes: ['brand'],
        title: 'Digital twin',
      },
      { path: '/library/voices', scopes: ['brand'], title: 'Assets' },
      { path: '/library/captions', scopes: ['brand'], title: 'Assets' },
    ],
  },
  {
    scopes: ['organization', 'brand'],
    surfaceKey: 'ads',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/ads/overview',
    switcherItems: ['ads'],
    pages: [
      '/ads',
      '/ads/overview',
      '/ads/campaigns',
      '/ads/creatives',
      '/ads/create',
      '/ads/recommendations',
      '/ads/accounts',
    ],
  },
  {
    scopes: ['organization', 'brand'],
    surfaceKey: 'newsletter',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/newsletter/issues',
    switcherItems: ['newsletter'],
    pages: [
      '/newsletter',
      '/newsletter/issues',
      '/newsletter/write',
      {
        path: '/newsletter/issues/:id',
        title: 'Issue',
        parent: { label: 'Issues', href: '/newsletter/issues' },
      },
      '/newsletter/subscribers',
      '/newsletter/analytics',
      '/newsletter/settings',
    ],
  },
  {
    scopes: ['organization', 'brand'],
    surfaceKey: 'publishing',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/publishing/overview',
    switcherItems: ['publishing'],
    pages: [
      '/publishing',
      { path: '/publishing/overview', help: 'publishingOverview' },
      { path: '/publishing/posts', help: 'publishingPosts' },
      {
        path: '/publishing/posts/:id',
        title: 'Post',
        parent: { label: 'Posts', href: '/publishing/posts' },
        rootHref: '/publishing/overview',
      },
      { path: '/publishing/calendar', help: 'publishingCalendar' },
      { path: '/publishing/approvals', help: 'publishingApprovalQueue' },
      {
        path: '/publishing/approvals/:run',
        title: 'Run',
        parent: { label: 'Approvals', href: '/publishing/approvals' },
      },
      {
        path: '/publishing/approvals/:run/:item',
        title: 'Item',
        parent: { label: 'Approvals', href: '/publishing/approvals' },
      },
      {
        path: '/publishing/batches/:approvalId',
        title: 'Batch',
        parent: { label: 'Approvals', href: '/publishing/approvals' },
      },
      { path: '/publishing/campaigns', help: 'publishingCampaigns' },
      {
        path: '/publishing/campaigns/new',
        title: 'New Campaign',
        parent: { label: 'Campaigns', href: '/publishing/campaigns' },
      },
      {
        path: '/publishing/campaigns/compare',
        parent: { label: 'Campaigns', href: '/publishing/campaigns' },
      },
      {
        path: '/publishing/campaigns/:id',
        title: 'Campaign',
        parent: { label: 'Campaigns', href: '/publishing/campaigns' },
      },
      {
        path: '/publishing/campaigns/:id/content',
        parent: { label: 'Campaigns', href: '/publishing/campaigns' },
      },
      {
        path: '/publishing/campaigns/:id/calendar',
        parent: { label: 'Campaigns', href: '/publishing/campaigns' },
      },
      {
        path: '/publishing/campaigns/:id/performance',
        parent: { label: 'Campaigns', href: '/publishing/campaigns' },
      },
      {
        path: '/publishing/campaigns/:id/ads',
        parent: { label: 'Campaigns', href: '/publishing/campaigns' },
      },
      {
        path: '/publishing/campaigns/:id/edit',
        parent: { label: 'Campaigns', href: '/publishing/campaigns' },
      },
    ],
  },
  {
    scopes: ['organization', 'brand'],
    surfaceKey: 'studio-editor',
    mode: 'canvas',
    productClass: 'contextual-action',
    telemetryClass: 'management',
    fallback: '/editor',
    switcherItems: ['editor'],
    pages: [
      {
        path: '/editor',
        title: 'Projects',
        help: 'studioEditor',
        isAgentOutput: true,
      },
      {
        path: '/editor/projects',
        scopes: ['organization'],
        isAgentOutput: true,
      },
      {
        path: '/editor/:id',
        title: 'Project',
        parent: { label: 'Projects', href: '/editor' },
        isAgentOutput: true,
      },
    ],
  },
  {
    scopes: ['brand'],
    surfaceKey: 'workspace-overview',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/workspace',
    pages: ['/'],
  },
  {
    scopes: ['brand'],
    surfaceKey: 'workspace-overview',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/workspace',
    switcherItems: ['workspace'],
    adapter: { key: 'brand-workspace-overview', status: 'embedded' },
    pages: [
      { path: '/workspace', title: 'Overview' },
      { path: '/workspace/overview', help: 'workspaceOverview' },
    ],
  },
  {
    scopes: ['brand'],
    surfaceKey: 'workspace',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/workspace',
    switcherItems: ['workspace'],
    pages: [
      { path: '/workspace/inbox', help: 'workspaceInbox' },
      { path: '/workspace/activity', help: 'workspaceActivity' },
      { path: '/workspace/tasks', help: 'workspaceTasks' },
      {
        path: '/workspace/tasks/:id',
        title: 'Task',
        parent: { label: 'Tasks', href: '/workspace/tasks' },
      },
    ],
  },
  {
    scopes: ['brand'],
    surfaceKey: 'studio-specialized',
    mode: 'canvas',
    productClass: 'contextual-action',
    telemetryClass: 'product',
    fallback: '/playground',
    switcherItems: ['playground', 'storyboard', 'turbo', 'motion', 'clipper'],
    adapterStatus: 'ready',
    pages: [
      {
        path: '/turbo',
        title: 'Projects',
        help: 'studioTurbo',
        isAgentOutput: true,
      },
      {
        path: '/turbo/:projectId',
        title: 'Project',
        parent: { label: 'Projects', href: '/turbo' },
        isAgentOutput: true,
      },
      {
        path: '/clipper',
        title: 'Projects',
        help: 'studioClipper',
        isAgentOutput: true,
      },
      {
        path: '/clipper/:projectId',
        title: 'Project',
        parent: { label: 'Projects', href: '/clipper' },
        isAgentOutput: true,
      },
      { path: '/playground', title: 'Canvas', help: 'studioPlayground' },
      { path: '/motion', title: 'Projects', isAgentOutput: true },
      {
        path: '/motion/:projectId',
        title: 'Project',
        parent: { label: 'Projects', href: '/motion' },
        isAgentOutput: true,
      },
      {
        path: '/storyboard',
        title: 'Runs',
        help: 'studioStoryboard',
        isAgentOutput: true,
      },
      {
        path: '/storyboard/:runId',
        title: 'Run',
        parent: { label: 'Runs', href: '/storyboard' },
        isAgentOutput: true,
      },
    ],
  },
  {
    scopes: ['brand'],
    surfaceKey: 'publishing',
    mode: 'canvas',
    productClass: 'contextual-action',
    telemetryClass: 'product',
    fallback: '/discovery/feed',
    switcherItems: ['discovery', 'publishing'],
    pages: [{ path: '/publishing/remix', help: 'publishingRemix' }],
  },
  {
    scopes: ['brand'],
    surfaceKey: 'analytics',
    mode: 'canvas',
    productClass: 'visual-data',
    telemetryClass: 'product',
    fallback: '/analytics',
    switcherItems: ['analytics'],
    adapterStatus: 'ready',
    pages: [
      { path: '/analytics', title: 'Overview' },
      { path: '/analytics/overview', help: 'analyticsOverview' },
      { path: '/analytics/accounts', help: 'analyticsAccounts' },
      {
        path: '/analytics/accounts/:id',
        title: 'Account',
        parent: { label: 'Accounts', href: '/analytics/accounts' },
      },
      { path: '/analytics/posts', help: 'analyticsPosts' },
      { path: '/analytics/brands', help: 'analyticsBrands' },
      {
        path: '/analytics/brands/:id',
        title: 'Brand Details',
        parent: { label: 'Brands', href: '/analytics/brands' },
      },
      {
        path: '/analytics/brands/:id/platforms/:platform',
        title: ':platform',
        parent: { label: 'Brand Details', href: '/analytics/brands/:id' },
      },
      { path: '/analytics/insights', help: 'analyticsInsights' },
      { path: '/analytics/hooks', help: 'analyticsHooks' },
      '/analytics/breakouts',
      {
        path: '/analytics/links',
        help: 'analyticsLinks',
        title: 'Short links',
      },
      { path: '/analytics/outliers', help: 'analyticsOutliers' },
      { path: '/analytics/performance-lab', help: 'analyticsPerformanceLab' },
      { path: '/analytics/streaks', help: 'analyticsStreaks' },
    ],
  },
  {
    scopes: ['brand'],
    surfaceKey: 'automation-workflows-editor',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/automation/workflows',
    switcherItems: ['automation'],
    pages: [
      {
        path: '/automation/workflows/new',
        parent: { label: 'Workflows', href: '/automation/workflows' },
        rootHref: '/automation/overview',
        title: 'New Workflow',
      },
      {
        path: '/automation/workflows/:id',
        parent: { label: 'Workflows', href: '/automation/workflows' },
        rootHref: '/automation/overview',
        title: 'Workflow',
      },
    ],
  },
  {
    scopes: ['brand'],
    surfaceKey: 'automation-management',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'management',
    fallback: '/automation',
    switcherItems: ['automation'],
    pages: [
      { path: '/automation/agents', help: 'automationAgents' },
      {
        path: '/automation/library/:type',
        title: ':type',
        rootHref: '/automation/overview',
      },
    ],
  },
  {
    scopes: ['brand'],
    surfaceKey: 'platforms',
    mode: 'canvas',
    productClass: 'control-plane',
    telemetryClass: 'product',
    fallback: '/workspace/overview',
    switcherItems: ['publishing', 'messages'],
    pages: [{ path: '/platforms/:platform', title: ':platform' }],
  },
];

export const ROUTE_MANIFEST: RouteManifest = {
  adminCategories: ROUTE_MANIFEST_ADMIN_CATEGORIES,
  adminPages: ROUTE_MANIFEST_ADMIN_PAGES,
  apps: ROUTE_MANIFEST_APPS,
  groups: ROUTE_MANIFEST_GROUPS,
};
