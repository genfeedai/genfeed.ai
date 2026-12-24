import { isBrandOnlyConnectorsHref } from './connectors-modal.constant';

const LEADING_SLASH_PATTERN = /^\//;
const QUERY_OR_HASH_PATTERN = /[?#]/u;

export const APP_ROUTES = {
  ROOT: '/',
  DRAFT_FEEDBACK: '/draft-feedback',
  AGENT_AUTH_CLAIM: '/agent-auth/claim',
  /** Organization page an external client opens to finish connecting an account. */
  CONNECT_SOCIAL: '/connect/social',
  FORGOT_PASSWORD: '/forgot-password',
  LOGIN: '/login',
  LOGIN_MAGIC_LINK: '/login/magic-link',
  LOGIN_PASSWORD: '/login/password',
  /** What a signed-out visitor sees first on Genfeed Cloud. */
  LOGIN_START: '/login/start',
  /** Genfeed's own public work, in the pages a visitor cannot open yet. */
  LOGIN_START_EXAMPLES: {
    ANALYTICS: '/login/start/examples/analytics',
    CALENDAR: '/login/start/examples/calendar',
    LIBRARY: '/login/start/examples/library',
  },
  LOGOUT: '/logout',
  MANAGED_CREDITS_SUCCESS: '/managed-credits/success',
  OAUTH: '/oauth',
  OAUTH_CHAT: '/oauth/chat',
  OAUTH_CLI: '/oauth/cli',
  OAUTH_CONSENT: '/oauth/consent',
  RESET_PASSWORD: '/reset-password',
  SIGN_UP: '/sign-up',
  SIGN_UP_MAGIC_LINK: '/sign-up/magic-link',
  SIGN_UP_PASSWORD: '/sign-up/password',
  /**
   * Support a creator (`/support/<handle>`): subscribe or tip; resolves to the
   * reader's organization.
   */
  SUPPORT: '/support',
  /**
   * Admin routes follow the sidebar rail: `/admin/<rail>/<page>`, details at
   * `/admin/<rail>/<page>/:id`. The page segment is the sidebar label. Scope,
   * status and type are query params, never path segments.
   */
  ADMIN: {
    ROOT: '/admin',
    OVERVIEW: {
      ACTIVITIES: '/admin/overview/activities',
      ANALYTICS: '/admin/overview/analytics',
      BUSINESS: '/admin/overview/business',
      ROOT: '/admin/overview',
    },
    CUSTOMERS: {
      AFFILIATE_REWARDS: '/admin/customers/affiliate-rewards',
      /** List at `/admin/customers/brands`; detail at `/admin/customers/brands/:id`. */
      BRANDS: '/admin/customers/brands',
      /** List at `/admin/customers/organizations`; detail at `.../:id`. */
      ORGANIZATIONS: '/admin/customers/organizations',
      ROOT: '/admin/customers',
      SUBSCRIPTIONS: '/admin/customers/subscriptions',
      /** List at `/admin/customers/users`; detail at `/admin/customers/users/:id`. */
      USERS: '/admin/customers/users',
    },
    CONTENT: {
      ELEMENTS: '/admin/content/elements',
      ELEMENTS_BLACKLISTS: '/admin/content/elements/blacklists',
      ELEMENTS_CAMERA_MOVEMENTS: '/admin/content/elements/camera-movements',
      ELEMENTS_CAMERAS: '/admin/content/elements/cameras',
      ELEMENTS_LENSES: '/admin/content/elements/lenses',
      ELEMENTS_LIGHTINGS: '/admin/content/elements/lightings',
      ELEMENTS_MOODS: '/admin/content/elements/moods',
      ELEMENTS_SCENES: '/admin/content/elements/scenes',
      ELEMENTS_SOUNDS: '/admin/content/elements/sounds',
      ELEMENTS_STYLES: '/admin/content/elements/styles',
      FOLDERS: '/admin/content/folders',
      FONT_FAMILIES: '/admin/content/font-families',
      GENERATIONS: '/admin/content/generations',
      INGREDIENTS: '/admin/content/ingredients',
      POSTS: '/admin/content/posts',
      PRESETS: '/admin/content/presets',
      ROOT: '/admin/content',
      TAGS: '/admin/content/tags',
      TEMPLATES: '/admin/content/templates',
      VOICE_LIBRARY: '/admin/content/voice-library',
    },
    AUTOMATION: {
      AGENT_FAILURES: '/admin/automation/agent-failures',
      AGENTS: '/admin/automation/agents',
      BOTS: '/admin/automation/bots',
      LEARNING: '/admin/automation/learning',
      /** List at `/admin/automation/models` (`?type=` filters); detail at `.../:id`. */
      MODELS: '/admin/automation/models',
      ROOT: '/admin/automation',
      TRAININGS: '/admin/automation/trainings',
      WORKFLOWS: '/admin/automation/workflows',
    },
    ECONOMICS: {
      COSTS: '/admin/economics/costs',
      OVERVIEW: '/admin/economics/overview',
      REVENUE: '/admin/economics/revenue',
      ROOT: '/admin/economics',
      UNIT_ECONOMICS: '/admin/economics/unit-economics',
    },
    PLATFORM: {
      ACCOUNTS: '/admin/platform/accounts',
      AGENT: '/admin/platform/agent',
      AI: '/admin/platform/ai',
      ANNOUNCEMENTS: '/admin/platform/announcements',
      BILLING: '/admin/platform/billing',
      FLAGS: '/admin/platform/flags',
      MEDIA: '/admin/platform/media',
      NOTIFICATIONS: '/admin/platform/notifications',
      PROVIDERS: '/admin/platform/providers',
      ROLES: '/admin/platform/roles',
      ROOT: '/admin/platform',
      SYSTEM_EMAILS: '/admin/platform/system-emails',
    },
  },
  ANALYTICS: {
    ROOT: '/analytics',
    BRANDS: '/analytics/brands',
    BREAKOUTS: '/analytics/breakouts',
    HOOKS: '/analytics/hooks',
    INSIGHTS: '/analytics/insights',
    /** Tracked links and the clicks they earned, per brand and per org. */
    LINKS: '/analytics/links',
    /** A brand's newsletter results: sends, opens, clicks and growth (#9727). */
    NEWSLETTER: '/analytics/newsletter',
    /**
     * Canonical analytics home. Bare ROOT permanently redirects here so Overview
     * is a complete path (same pattern as workspace/overview).
     */
    OVERVIEW: '/analytics/overview',
    OUTLIERS: '/analytics/outliers',
    ACCOUNTS: '/analytics/accounts',
    PERFORMANCE_LAB: '/analytics/performance-lab',
    POSTS: '/analytics/posts',
    STREAKS: '/analytics/streaks',
  },
  AGENT: {
    ROOT: '/agent',
    JOURNEY: '/agent/journey',
    NEW: '/agent/new',
    /** The master conversation beside the Threads list. */
    THREADS: '/agent/threads',
  },
  AUTOMATION: {
    /** Content-run history: briefs handed off from Discovery through publish. */
    CONTENT_RUNS: '/automation/content-runs',
    /**
     * Agent roster. Detail pages nest at `/automation/agents/:agentId`.
     */
    AGENTS: '/automation/agents',
    TWITCH_CHAT: '/automation/library/twitch-chat',
    YOUTUBE_CHAT: '/automation/library/youtube-chat',
    /**
     * Canonical Automation home. Bare ROOT permanently redirects here so Overview
     * is a complete path (same pattern as workspace/overview).
     */
    OVERVIEW: '/automation/overview',
    ROOT: '/automation',
    RUNS: '/automation/runs',
    /** Old address: redirects to the schedules view of Runs. */
    SCHEDULED: '/automation/scheduled',
    /**
     * Agent Programs (budget/quota wrappers around strategies).
     * UI label is "Programs"; path kept for deep-link stability.
     * Marketer multi-platform content campaigns belong in Publishing (P1).
     */
    CAMPAIGNS: '/automation/campaigns',
    CAMPAIGNS_NEW: '/automation/campaigns/new',
    /**
     * Pipeline canvas library (merged former /workflows surface). Templates is
     * its own path beside the library.
     */
    WORKFLOWS: '/automation/workflows',
    WORKFLOWS_TEMPLATES: '/automation/workflows/templates',
    WORKFLOWS_NEW: '/automation/workflows/new',
  },
  DISCOVERY: {
    ADS: '/discovery/ads',
    /**
     * Canonical Discovery home: one feed of outside signals. Bare ROOT
     * permanently redirects here so Feed is a complete path.
     */
    FEED: '/discovery/feed',
    /** News ranked on the brand's niche, each story one click from a draft. */
    NEWS: '/discovery/news',
    ROOT: '/discovery',
    /** Market trends: topics, viral videos, hashtags, sounds, source health. */
    TRENDS: '/discovery/trends',
  },
  /**
   * Prefix of the retired long-form editor aliases (`/edit/article/{id}`,
   * `/edit/newsletter/{id}`). Long-form editing uses `/publishing/posts/{id}`.
   * Distinct from STUDIO.EDITOR (`/editor`), the Remotion project canvas.
   */
  EDIT: {
    ROOT: '/edit',
  },
  LIBRARY: {
    /**
     * Canonical library home: the unified asset browser with nothing seeded.
     * Bare ROOT redirects here. A path is a page with its own data (All
     * assets, Imported, Trash, Voices, Captions, References). Type, Starred,
     * Recent, a shelf, folder, search and the other filters list the same
     * assets, only fewer, so they are query params (`LIBRARY_QUERY_KEYS`).
     */
    ASSETS: '/library/assets',
    /** One asset type over All assets. See `LIBRARY_TYPE_CATEGORIES`. */
    AVATARS: '/library/assets?type=avatar',
    /** #9684 record and train a digital twin of yourself. */
    AVATAR_TWIN: '/library/avatars/twin',
    CAPTIONS: '/library/captions',
    GIFS: '/library/assets?type=gif',
    IMAGES: '/library/assets?type=image',
    /**
     * Uploaded and imported assets, apart from generated output. The browser
     * seeds the origin axis (`UPLOADED`, `IMPORTED`).
     */
    IMPORTED: '/library/imported',
    MUSIC: '/library/assets?type=audio',
    /** #5502 Library home: what needs attention, linking into Assets filters. */
    OVERVIEW: '/library/overview',
    /** Assets touched most recently, newest first. */
    RECENT: '/library/assets?sort=recent',
    /**
     * #5502 reusable identities (characters today; locations, styles and
     * products via #6012) that generations reference by name.
     */
    REFERENCES: '/library/references',
    ROOT: '/library',
    STARRED: '/library/assets?starred=true',
    TRASH: '/library/trash',
    VIDEOS: '/library/assets?type=video',
    VOICES: '/library/voices',
    VOICE_STUDIO: '/library/voices/record',
  },
  MESSAGES: {
    /**
     * Outreach / growth engagement sequences (DMs, launches).
     * Lives in Messages — send-side of the engagement inbox.
     */
    OUTREACH: '/messages/outreach',
    OUTREACH_NEW: '/messages/outreach/new',
    /**
     * Author replies on your own posts (reply-bot surface).
     */
    REPLIES: '/messages/replies',
    /**
     * Throttled social reply drip (not a blast sender).
     */
    REPLY_DRIP: '/messages/reply-drip',
    ROOT: '/messages',
  },
  /**
   * Per-destination brand hub (`/platforms/:platform`).
   * Composition page — queue, engage, connect, and create shortcuts.
   */
  PLATFORMS: {
    ROOT: '/platforms',
  },
  ONBOARDING: {
    BRAND: '/onboarding/brand',
    CORPUS: '/onboarding/corpus',
    FIRST_SYSTEM: '/onboarding/first-system',
    /** The plan and credits choice a never-paid organization lands on. */
    PLANS: '/onboarding/plans',
    POSITIONING: '/onboarding/positioning',
    POST_SIGNUP: '/onboarding/post-signup',
    PROVIDERS: '/onboarding/providers',
    ROOT: '/onboarding',
    SUCCESS: '/onboarding/success',
    SUMMARY: '/onboarding/summary',
  },
  /** Ads a brand already runs: campaigns, ad sets, ads and results (#13403). */
  ADS: {
    ROOT: '/ads',
    CAMPAIGNS: '/ads/campaigns',
  },
  NEWSLETTER: {
    ROOT: '/newsletter',
    ISSUES: '/newsletter/issues',
    WRITE: '/newsletter/write',
    SUBSCRIBERS: '/newsletter/subscribers',
    ANALYTICS: '/newsletter/analytics',
    SETTINGS: '/newsletter/settings',
  },
  PUBLISHING: {
    /**
     * Approvals queue: `/publishing/approvals`, a Turbo run at
     * `/publishing/approvals/:run` and one of its items at
     * `/publishing/approvals/:run/:item`. Build those with
     * `createPublishingApprovalsRoute`.
     */
    APPROVALS: '/publishing/approvals',
    /** Scheduled content on a calendar. */
    CALENDAR: '/publishing/calendar',
    /**
     * Publish content Campaigns — named, dated, cross-platform programs.
     * Distinct from Automate Programs (`APP_ROUTES.AUTOMATION.CAMPAIGNS`).
     */
    CAMPAIGNS: '/publishing/campaigns',
    CAMPAIGNS_NEW: '/publishing/campaigns/new',
    /**
     * Canonical Publishing home (dashboard). Bare ROOT permanently redirects
     * here so Overview is a complete path that does not prefix-match Review /
     * Posts / etc. (same pattern as workspace/discovery/library).
     */
    OVERVIEW: '/publishing/overview',
    /**
     * Canonical Posts list + type-aware editor. Every post lifecycle state
     * (draft, scheduled, pending, processing, published, failed) is a query
     * param filter on this single route — see
     * `createPublishingPostsFilterRoute` — never a dedicated path.
     * - List: `/publishing/posts` (New Post opens the composer modal)
     * - Editor: `/publishing/posts/:id` (social post today; article/newsletter
     *   can share this path once kind resolution is wired)
     */
    POSTS: '/publishing/posts',
    /** A brand's newsletter audience: add, import and export (#9724). */
    NEWSLETTER: '/publishing/newsletter',
    /** A brand's newsletter sending settings (#9723). */
    NEWSLETTER_SETTINGS: '/publishing/newsletter/settings',
    /**
     * Remix is a contextual **action** (Discovery/Library button), not a module
     * page. This path is the deep-link target for that action only — never a
     * Publishing nav item.
     */
    REMIX: '/publishing/remix',
    ROOT: '/publishing',
  },
  SETTINGS: {
    AGENT: '/settings/agent',
    AGENT_CONTEXT: '/settings/agent/context',
    AGENT_LEARNING: '/settings/agent/learning',
    AGENT_RECEIPTS: '/settings/agent/receipts',
    BRAND_KIT: '/settings/brand-kit',
    BRAND_KIT_RULES: '/settings/brand-kit/rules',
    BRAND_KIT_SETUP: '/settings/brand-kit/setup',
    BRAND_KIT_STRATEGY: '/settings/brand-kit#strategy',
    BRAND_KIT_VOICE: '/settings/brand-kit#voice',
    BRANDS: '/settings/brands',
    CREDITS: '/settings/credits',
    /** Desktop only: the workspace folder and the editing tools on this computer. */
    DESKTOP: '/settings/desktop',
    /** What creators earned from readers, and what the organization paid. */
    EARNINGS: '/settings/earnings',
    /**
     * Brand Knowledge: saved sources generations cite. Lives next to Brand
     * Kit, separate from the asset library.
     */
    KNOWLEDGE: '/settings/knowledge',
    /** Referral link, rewards and history (billing-enabled deployments). */
    REFERRALS: '/settings/referrals',
    SUBSCRIPTION: '/settings/subscription',
    ELEMENTS_SCENES: '/settings/elements/scenes',
    ABOUT: '/settings/about',
    HELP: '/settings/help',
    MEMBERS: '/settings/members',
    /** Which tools the organization can use; the Store links turned-off apps here. */
    MODULES: '/settings/modules',
    /** Personal email and future in-app notification preferences. */
    NOTIFICATIONS: '/settings/notifications',
    /** Creation heatmap, streaks, and setup checklist. */
    PROGRESS: '/settings/progress',
    MODEL_CUSTOM: '/settings/models/custom',
    MODEL_IMAGE: '/settings/models?type=image',
    MODELS: '/settings/models',
    MODEL_TRAININGS: '/settings/models/trainings',
    MODEL_VIDEO: '/settings/models?type=video',
    PERSONAL: '/settings/personal',
    /** A brand's own profile: the public page, its accounts and its posts. */
    PROFILE: '/settings/profile',
    /** A brand's website links, as a table. */
    LINKS: '/settings/links',
    /**
     * Org agent/automation defaults. Menu label is Agents — keep the slug
     * identical.
     */
    AGENTS: '/settings/agents',
    /**
     * Org-shared agent memory governance. Cloud/EE only — personal memory
     * stays on the agent surface.
     */
    MEMORY: '/settings/memory',
    PUBLISHING: '/settings/publishing',
    /** Named groups of connected accounts to publish to together, as a table. */
    POSTING_SETS: '/settings/posting-sets',
    /** Feeds that turn into posts for chosen channels, as a table. */
    RSS_SOURCES: '/settings/rss-sources',
    /** Whether each connected account can publish, as a table. */
    READINESS: '/settings/readiness',
    /**
     * Organization settings home. Bare `/:orgSlug/~/settings` redirects here
     * the same way Workspace ROOT redirects to Overview.
     */
    GENERAL: '/settings/general',
    ROOT: '/settings',
    /** Brand-enabled agent skills and organization-owned skill variants. */
    SKILLS: '/settings/skills',
    USAGE: '/settings/usage',
  },
  /** #5502 native app catalog; installation is per organization membership. */
  APPS: {
    ROOT: '/apps',
  },
  /**
   * The former Studio apps. Each is its own top-level product root
   * (`/turbo`, `/storyboard`, ...) with no Studio parent, so a bare `/studio`
   * is not a route; the old `/studio/<app>` paths are gone, not redirected.
   * These are production surfaces only: one-off "make me an image/video" generation
   * lives in the Agent (`AGENT.NEW`).
   */
  STUDIO: {
    CLIPPER: '/clipper',
    EDITOR: '/editor',
    MOTION: '/motion',
    /**
     * The single-asset playground: every generatable type behind one prompt
     * bar. Asset type is composer state, never a route segment.
     */
    PLAYGROUND: '/playground',
    STORYBOARD: '/storyboard',
    TURBO: '/turbo',
  },
  WORKSPACE: {
    ACTIVITY: '/workspace/activity',
    INBOX: '/workspace/inbox',
    /**
     * Canonical workspace home. Bare ROOT (`/workspace`) redirects here so the
     * Overview nav item is a complete path that does not prefix-match
     * Activity/Tasks/Inbox (same pattern as Studio → Storyboard, Discovery →
     * Discovery).
     */
    OVERVIEW: '/workspace/overview',
    ROOT: '/workspace',
    TASKS: '/workspace/tasks',
  },
} as const;

export const APP_ROUTE_PREFIXES = {
  ADMIN: APP_ROUTES.ADMIN.ROOT,
  ADS: APP_ROUTES.ADS.ROOT,
  ANALYTICS: APP_ROUTES.ANALYTICS.ROOT,
  AGENT: APP_ROUTES.AGENT.ROOT,
  AUTOMATION: APP_ROUTES.AUTOMATION.ROOT,
  DISCOVERY: APP_ROUTES.DISCOVERY.ROOT,
  EDIT: APP_ROUTES.EDIT.ROOT,
  LIBRARY: '/library',
  MESSAGES: APP_ROUTES.MESSAGES.ROOT,
  NEWSLETTER: APP_ROUTES.NEWSLETTER.ROOT,
  OVERVIEW: '/overview',
  PLATFORMS: APP_ROUTES.PLATFORMS.ROOT,
  PUBLISHING: APP_ROUTES.PUBLISHING.ROOT,
  SETTINGS: APP_ROUTES.SETTINGS.ROOT,
  WORKSPACE: APP_ROUTES.WORKSPACE.ROOT,
  PLAYGROUND: APP_ROUTES.STUDIO.PLAYGROUND,
  STORYBOARD: APP_ROUTES.STUDIO.STORYBOARD,
  TURBO: APP_ROUTES.STUDIO.TURBO,
  MOTION: APP_ROUTES.STUDIO.MOTION,
  CLIPPER: APP_ROUTES.STUDIO.CLIPPER,
  EDITOR: APP_ROUTES.STUDIO.EDITOR,
} as const;

/** Product roots of the former Studio apps, in app-rail order. */
export const STUDIO_APP_ROUTE_PREFIXES = [
  APP_ROUTE_PREFIXES.PLAYGROUND,
  APP_ROUTE_PREFIXES.STORYBOARD,
  APP_ROUTE_PREFIXES.TURBO,
  APP_ROUTE_PREFIXES.MOTION,
  APP_ROUTE_PREFIXES.CLIPPER,
  APP_ROUTE_PREFIXES.EDITOR,
] as const;

export const APP_ROUTE_TEMPLATES = {
  BRAND: '/:orgSlug/:brandSlug',
  BRAND_PROFILE: '/:orgSlug/:brandSlug/settings/profile',
  BRAND_SETTINGS: '/:orgSlug/:brandSlug/settings',
  ORGANIZATION: '/:orgSlug/~',
  ORGANIZATION_SETTINGS: '/:orgSlug/~/settings',
  PERSONAL_SETTINGS: APP_ROUTES.SETTINGS.PERSONAL,
} as const;

/**
 * Personal settings live on the unscoped `/settings/*` shell. These child
 * segments must not be rewritten onto `/:orgSlug/~/settings/*`.
 */
export const PERSONAL_SETTINGS_CHILD_SEGMENTS = [
  'personal',
  'notifications',
  'progress',
  'help',
  'about',
  'desktop',
] as const;

export function isPersonalSettingsPath(pathname: string): boolean {
  if (pathname === APP_ROUTES.SETTINGS.ROOT) {
    return true;
  }

  if (!pathname.startsWith(`${APP_ROUTES.SETTINGS.ROOT}/`)) {
    return false;
  }

  const segment =
    pathname.slice(APP_ROUTES.SETTINGS.ROOT.length + 1).split('/')[0] ?? '';

  return (PERSONAL_SETTINGS_CHILD_SEGMENTS as readonly string[]).includes(
    segment,
  );
}

/** Artifact type → canonical editor route root. */
export const ARTIFACT_EDITOR_ROUTES = {
  article: APP_ROUTES.PUBLISHING.POSTS,
  newsletter: APP_ROUTES.NEWSLETTER.ISSUES,
  post: APP_ROUTES.PUBLISHING.POSTS,
} as const;

export type ArtifactEditorType = keyof typeof ARTIFACT_EDITOR_ROUTES;

type NestedRouteValue<T> = T extends string
  ? T
  : T extends Readonly<Record<string, unknown>>
    ? NestedRouteValue<T[keyof T]>
    : never;

export type AppRoute = NestedRouteValue<typeof APP_ROUTES>;
export type AppRoutePrefix =
  (typeof APP_ROUTE_PREFIXES)[keyof typeof APP_ROUTE_PREFIXES];

function normalizeScopedRoutePath(path: string): string {
  if (path.length === 0 || path === APP_ROUTES.ROOT) {
    return '';
  }

  return path.startsWith('/') ? path : `/${path}`;
}

export function createBrandAppRoute(
  orgSlug: string,
  brandSlug: string,
  path: string = APP_ROUTES.ROOT,
): string {
  return `/${orgSlug}/${brandSlug}${normalizeScopedRoutePath(path)}`;
}

/**
 * Inverse of {@link createBrandAppRoute} / {@link createOrganizationAppRoute}.
 * Parent layouts sit above `[orgSlug]/[brandSlug]`, so `useParams()` there
 * cannot see the current brand. Parse the URL instead.
 */
export const RESERVED_APP_ROOT_SEGMENTS: ReadonlySet<string> = new Set(
  [
    ...Object.values(APP_ROUTE_PREFIXES).map(
      (prefix) => prefix.replace(LEADING_SLASH_PATTERN, '').split('/')[0] ?? '',
    ),
    APP_ROUTES.LOGIN.replace(/^\//, ''),
    APP_ROUTES.LOGOUT.replace(/^\//, ''),
    APP_ROUTES.SIGN_UP.replace(/^\//, ''),
    APP_ROUTES.SUPPORT.replace(/^\//, ''),
    APP_ROUTES.OAUTH.replace(/^\//, ''),
    'draft-feedback',
    'agent-auth',
    'api',
    'desktop',
    'forgot-password',
    'ingest',
    'managed-credits',
    'monitoring',
    'onboarding',
    'request-access',
    'reset-password',
    'serwist',
    'sign-in',
    'trpc',
    'v1',
  ].filter(Boolean),
);

/**
 * Whether `slug` collides with a top-level app segment. Organization slugs and
 * brand handles share the first URL segment with these roots, so neither may
 * take one.
 */
export function isReservedAppRootSegment(slug: string): boolean {
  return RESERVED_APP_ROOT_SEGMENTS.has(slug.trim().toLowerCase());
}

export function parseScopedAppPath(pathname: string): {
  brandSlug: string;
  orgSlug: string;
} {
  const parts = pathname.split('/').filter(Boolean);
  const first = parts[0];

  // Known product roots stay unscoped. Every other lone segment is handled by
  // the `/:orgSlug` landing route and must be reconciled as organization scope
  // before tenant content mounts.
  if (!first || RESERVED_APP_ROOT_SEGMENTS.has(first)) {
    return { brandSlug: '', orgSlug: '' };
  }

  if (parts.length === 1) {
    return { brandSlug: '', orgSlug: first };
  }

  if (parts[1] === '~') {
    return { brandSlug: '', orgSlug: first };
  }

  return { brandSlug: parts[1] ?? '', orgSlug: first };
}

const AUTH_CONTINUATION_ROUTE_PREFIXES = [
  ...Object.values(APP_ROUTE_PREFIXES),
  APP_ROUTES.OAUTH,
  APP_ROUTES.ONBOARDING.ROOT,
  '/agent-auth',
  '/managed-credits',
  '/request-access',
] as const;
const AUTH_CONTINUATION_SCOPE_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

function decodeAppPathname(pathname: string): string | null {
  let decoded = pathname;

  try {
    for (let pass = 0; pass < 3; pass += 1) {
      const next = decodeURIComponent(decoded);
      if (next === decoded) {
        break;
      }
      decoded = next;
    }
  } catch {
    return null;
  }

  if (
    !decoded.startsWith('/') ||
    decoded.startsWith('//') ||
    decoded.includes('\\') ||
    [...decoded].some((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint <= 31 || codePoint === 127;
    })
  ) {
    return null;
  }

  return decoded;
}

/**
 * Whether a pathname is a user-facing Genfeed navigation destination.
 *
 * Authentication continuations use this positive product-route boundary so
 * infrastructure endpoints and future runtime mounts cannot become post-login
 * destinations merely because they share the app origin.
 */
export function isUserFacingAppPathname(pathname: string): boolean {
  const decoded = decodeAppPathname(pathname);
  if (!decoded) {
    return false;
  }

  if (decoded === APP_ROUTES.ROOT) {
    return true;
  }

  const normalized = decoded.toLowerCase();
  if (
    AUTH_CONTINUATION_ROUTE_PREFIXES.some(
      (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
    )
  ) {
    return true;
  }

  const scope = parseScopedAppPath(normalized);
  return (
    AUTH_CONTINUATION_SCOPE_SLUG_RE.test(scope.orgSlug) &&
    (!scope.brandSlug || AUTH_CONTINUATION_SCOPE_SLUG_RE.test(scope.brandSlug))
  );
}

/** Query param that selects one conversation in the Messages inbox. */
export const MESSAGES_CONVERSATION_QUERY_PARAM = 'socialConversation';

/** #5502 query param that seeds the Messages inbox type filter (`dm`, `reply`, `comment`). */
export const MESSAGES_TYPE_QUERY_PARAM = 'type';

/** Query param of the Messages Status filter; the default (Inbox) is omitted. */
export const MESSAGES_STATUS_QUERY_PARAM = 'status';

/** Brand-relative path that opens one Messages conversation. */
export function createMessagesConversationRoute(
  conversationId: string,
): string {
  return `${APP_ROUTES.MESSAGES.ROOT}?${MESSAGES_CONVERSATION_QUERY_PARAM}=${encodeURIComponent(conversationId)}`;
}

/** Brand-relative path to a destination hub: `/platforms/instagram`. */
export function createPlatformHomeRoute(platform: string): string {
  return `${APP_ROUTES.PLATFORMS.ROOT}/${encodeURIComponent(platform)}`;
}

/** Append a `platform=` filter to an existing brand-relative path. */
export function withPlatformQuery(path: string, platform: string): string {
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}platform=${encodeURIComponent(platform)}`;
}

/** Names the organization a plans link is for. */
export const PLANS_ORGANIZATION_PARAM = 'organization';

/**
 * The plans page for one organization. The browser that opens the link may be
 * signed in to another of the person's organizations, so a link handed out of
 * the app always says which one it pays for.
 */
export function createOrganizationPlansRoute(organizationSlug: string): string {
  return `${APP_ROUTES.ONBOARDING.PLANS}?${PLANS_ORGANIZATION_PARAM}=${encodeURIComponent(organizationSlug)}`;
}

export function createOrganizationAppRoute(
  orgSlug: string,
  path: string = APP_ROUTES.ROOT,
): string {
  return `/${orgSlug}/~${normalizeScopedRoutePath(toOrganizationScopePath(path))}`;
}

/**
 * Settings that only exist under `/:org/:brand/settings/*` — there is no
 * org-level `/:org/~/settings/...` page for them.
 */
const BRAND_ONLY_SETTINGS_PREFIXES = [
  APP_ROUTES.SETTINGS.PROFILE,
  APP_ROUTES.SETTINGS.LINKS,
  APP_ROUTES.SETTINGS.AGENT,
  APP_ROUTES.SETTINGS.PUBLISHING,
  APP_ROUTES.SETTINGS.POSTING_SETS,
  APP_ROUTES.SETTINGS.RSS_SOURCES,
  APP_ROUTES.SETTINGS.READINESS,
  APP_ROUTES.SETTINGS.SKILLS,
  APP_ROUTES.SETTINGS.KNOWLEDGE,
  APP_ROUTES.SETTINGS.BRAND_KIT_SETUP,
  APP_ROUTES.SETTINGS.AGENT_CONTEXT,
  APP_ROUTES.SETTINGS.BRAND_KIT_RULES,
  APP_ROUTES.SETTINGS.BRAND_KIT,
] as const;

export function isBrandOnlySettingsPath(pathname: string): boolean {
  const path = pathname.split(QUERY_OR_HASH_PATTERN)[0] ?? pathname;

  return BRAND_ONLY_SETTINGS_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

function workspaceSurfacePath(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length < 3) {
    return APP_ROUTES.WORKSPACE.OVERVIEW;
  }

  return `/${parts.slice(2).join('/')}`;
}

function toOrganizationScopePath(brandScopedPath: string): string {
  const path = brandScopedPath.startsWith('/')
    ? brandScopedPath
    : `/${brandScopedPath}`;

  return isBrandOnlySettingsPath(path) || isBrandOnlyConnectorsHref(path)
    ? APP_ROUTES.SETTINGS.BRANDS
    : path;
}

/**
 * Client-side org switch keeps the current app surface. Brand-only settings
 * fall back to the org brands hub so the destination is never a 404.
 */
export function getOrgSwitchHref(
  nextOrgSlug: string,
  pathname: string,
): string {
  return createOrganizationAppRoute(
    nextOrgSlug,
    toOrganizationScopePath(workspaceSurfacePath(pathname)),
  );
}

/**
 * Build the brand-relative path to an artifact's dedicated editor page.
 * Pass the result through `useOrgUrl().href()` to scope it to org + brand.
 *
 * Posts and articles share the Publishing content desk. Newsletter issues
 * open in their own app; the Publishing desk still resolves old issue links.
 * `artifactType` is kept so callers stay explicit when constructing links.
 */
export function createArtifactEditorRoute(
  artifactType: ArtifactEditorType,
  artifactId: string,
): string {
  return `${ARTIFACT_EDITOR_ROUTES[artifactType]}/${artifactId}`;
}
