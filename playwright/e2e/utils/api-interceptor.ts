import {
  ActivityKey,
  AnalyticsMetric,
  AnalyticsMetricAvailability,
  BrandInterviewStatus,
  type IngredientCategory,
  LibraryShelf,
  Platform,
  SubscriptionStatus,
  TargetAnalyticsCollectionState,
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type { ChannelVideoStatus } from '@genfeedai/contracts/api-types/contracts/channel-video.contract';
import {
  APP_ROUTES,
  DEFAULT_PLATFORM_FLAGS,
  EXPERT_FIRST_SYSTEM_CREDIT_COST,
  NATIVE_SECONDARY_APP_IDS,
} from '@genfeedai/contracts/constants';
import type {
  AdminModelDetail,
  AdminModelPricingReport,
  AdminModelUsageReport,
  AdsResearchResponse,
  AdWatchlistPlatformReadiness,
  IAccountAnalytics,
  IAccountAnalyticsDetail,
  IAccountAnalyticsList,
  IAgentBrandContextSnapshot,
  IAnalyticsPeriodOverview,
  IBillingAccountOwnOrganizationView,
  IBotAccountLinkOverview,
  IBrandInterviewStartResult,
  IBrandMemoryInsight,
  IBrandSubscriberStats,
  IByokProviderStatus,
  ICostReportSummary,
  ICreditsBreakdown,
  IEmailPerformanceReport,
  IEntityStatsTotals,
  IExpertPathStatus,
  ILibrarySummary,
  INewsletterAnalytics,
  INewsletterSettings,
  INewsletterUsage,
  IReferralProgram,
  ISignedInDevice,
  ISystemNotificationOverview,
  ITrendHashtag,
  ITrendSound,
  IUnitEconomicsReport,
  IWorkflowExecution,
  IXGrowthReport,
  LinkResults,
  OrganizationCreditUsageResponse,
  ResearchScanStatus,
  SocialSourcesResponse,
} from '@genfeedai/contracts/interfaces';
import type { Page, Route } from '@playwright/test';
import {
  createPlaywrightApiRoutePattern,
  playwrightApiEndpoint,
} from '../config/environment';
import { waitRealTime } from './real-time';

/**
 * API Interceptor for Playwright E2E Tests
 *
 * CRITICAL: This module intercepts ALL API calls to prevent real backend operations.
 * It ensures tests never trigger actual AI generation, billing, or external services.
 *
 * @module api-interceptor
 */

interface MockUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  imageUrl: string;
  createdAt: string;
  updatedAt: string;
}

interface MockOrganization {
  id: string;
  name: string;
  slug: string;
  imageUrl: string;
  createdAt: string;
  updatedAt: string;
  /** Set when a spec needs an account-type-specific surface (Expert Path). */
  accountType?: string;
}

interface MockIngredient {
  id: string;
  type: string;
  category: IngredientCategory;
  status: string;
  url: string;
  createdAt: string;
  updatedAt: string;
}

interface MockSubscription {
  id: string;
  status: SubscriptionStatus;
  plan: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
}

interface MockBrand {
  id: string;
  name: string;
  label: string;
  slug: string;
  imageUrl: string;
  description: string;
  scope: string;
  credentials: unknown[];
  links: unknown[];
  createdAt: string;
  updatedAt: string;
  isFleetEnabled: boolean;
  organizationId: string;
  organization: MockOrganization;
}

interface MockOrganizationSettings {
  hasOrganizationBilling: boolean;
  hasPaidModuleSubscription: boolean;
  isReleasePreviewEnabled: boolean;
  moduleOverrides: Record<string, boolean>;
  releasedItemIds: string[];
  id: string;
  isFleetNsfwVisible: boolean;
  defaultAvatarIngredientId: string | null;
  defaultVoiceId: string | null;
  defaultVoiceRef: {
    provider: string;
    voiceId: string;
  } | null;
}

interface MockFleetCapabilities {
  isByokEnabled: boolean;
  isFleetAvailable: boolean;
}

interface JsonApiDocument<T> {
  data: {
    id: string;
    type: string;
    attributes: T;
  };
}

interface JsonApiCollectionDocument<T> {
  data: Array<{
    id: string;
    type: string;
    attributes: T;
  }>;
  meta?: {
    totalCount: number;
    page: number;
    pageSize: number;
  };
}

export function generateMockUser(overrides: Partial<MockUser> = {}): MockUser {
  return {
    createdAt: new Date().toISOString(),
    email: 'test@genfeed.ai',
    firstName: 'Test',
    id: 'mock-user-id-12345',
    imageUrl: 'https://cdn.genfeed.ai/avatars/default.png',
    lastName: 'User',
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * Generates a mock IUser payload suitable for API responses.
 * Includes isOnboardingCompleted: true so OnboardingGuard passes through.
 */
export function generateMockApiUser(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    avatar: 'https://cdn.genfeed.ai/avatars/default.png',
    authProviderId: 'mock-user-id-e2e-test',
    createdAt: new Date().toISOString(),
    email: 'test@genfeed.ai',
    firstName: 'Test',
    handle: 'testuser',
    id: 'mock-user-id-e2e-test',
    isOnboardingCompleted: true,
    lastName: 'User',
    onboardingCompletedAt: new Date(Date.now() - 86400000).toISOString(),
    onboardingStepsCompleted: ['profile', 'organization', 'subscription'],
    onboardingType: 'CREATOR',
    settings: {
      id: 'mock-settings-id',
      isFirstLogin: false,
      language: 'en',
      notifications: true,
      theme: 'dark',
      timezone: 'UTC',
    },
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export function generateMockOrganization(
  overrides: Partial<MockOrganization> = {},
): MockOrganization {
  return {
    createdAt: new Date().toISOString(),
    id: 'mock-org-id-12345',
    imageUrl: 'https://cdn.genfeed.ai/orgs/default.png',
    name: 'Test Organization',
    slug: 'test-org',
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export function generateMockBrand(
  overrides: Partial<MockBrand> = {},
): MockBrand {
  return {
    createdAt: new Date().toISOString(),
    credentials: [],
    description: 'Default mock brand',
    id: 'brand-1',
    imageUrl: 'https://cdn.genfeed.ai/mock/brands/brand-1.png',
    isFleetEnabled: false,
    label: 'Brand 1',
    links: [],
    name: 'Brand 1',
    // The real IBrand contract always nests a full organization relation
    // (packages/contracts/src/interfaces/organization/brand.interface.ts). Without it,
    // getBrandOrganizationSlug() in brand-context.helpers.ts can never resolve
    // a slug, which permanently fails any page's org/brand scope-match guard
    // (nightly full tier, #2982).
    organization: generateMockOrganization({
      id: 'mock-org-id-e2e-test',
      name: 'Test Organization',
      slug: 'test-org',
    }),
    organizationId: 'mock-org-id-e2e-test',
    scope: 'private',
    slug: 'brand-1',
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export function generateMockOrganizationSettings(
  overrides: Partial<MockOrganizationSettings> = {},
): MockOrganizationSettings {
  return {
    defaultAvatarIngredientId: null,
    defaultVoiceId: null,
    defaultVoiceRef: null,
    id: 'org-settings-1',
    hasOrganizationBilling: true,
    hasPaidModuleSubscription: true,
    // #5502 the e2e organization is on release preview, so founder-only
    // modules follow their own module switches.
    isReleasePreviewEnabled: true,
    moduleOverrides: {
      playground: true,
      storyboard: true,
      motion: true,
      clipper: true,
      turbo: true,
      editor: true,
      automation: true,
      messages: true,
    },
    releasedItemIds: [],
    isFleetNsfwVisible: false,
    ...overrides,
  };
}

export function generateMockFleetCapabilities(
  overrides: Partial<MockFleetCapabilities> = {},
): MockFleetCapabilities {
  return {
    isByokEnabled: false,
    isFleetAvailable: false,
    ...overrides,
  };
}

export function generateMockIngredient(
  type: string,
  overrides: Partial<MockIngredient> = {},
): MockIngredient {
  const baseId = `mock-${type}-${Date.now()}`;
  return {
    category: type.toUpperCase() as IngredientCategory,
    createdAt: new Date().toISOString(),
    id: baseId,
    status: 'completed',
    type,
    updatedAt: new Date().toISOString(),
    url: `https://cdn.genfeed.ai/mock/${type}/${baseId}.${type === 'video' ? 'mp4' : 'png'}`,
    ...overrides,
  };
}

export function generateMockSubscription(
  overrides: Partial<MockSubscription> = {},
): MockSubscription {
  const now = new Date();
  const nextMonth = new Date(now);
  nextMonth.setMonth(nextMonth.getMonth() + 1);

  return {
    currentPeriodEnd: nextMonth.toISOString(),
    currentPeriodStart: now.toISOString(),
    id: 'mock-subscription-id-12345',
    plan: 'pro',
    status: SubscriptionStatus.ACTIVE,
    ...overrides,
  };
}

// ----------------------------------------------------------------------------
// JSON:API Response Helpers
// ----------------------------------------------------------------------------

function wrapInJsonApi<T>(
  data: T,
  type: string,
  id: string,
): JsonApiDocument<T> {
  return {
    data: {
      attributes: data,
      id,
      type,
    },
  };
}

function wrapCollectionInJsonApi<T>(
  items: T[],
  type: string,
  idPrefix: string,
): JsonApiCollectionDocument<T> {
  return {
    data: items.map((item, index) => ({
      attributes: item,
      id: `${idPrefix}-${index}`,
      type,
    })),
    meta: {
      page: 1,
      pageSize: items.length,
      totalCount: items.length,
    },
  };
}

export function buildReferralProgramMockBody(): JsonApiDocument<IReferralProgram> {
  const program: IReferralProgram = {
    code: 'e2e-referral-code',
    convertedCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    earnedCredits: 0,
    id: 'mock-referral-program',
    isDeleted: false,
    pendingCredits: 0,
    recentRewards: [],
    referralCount: 0,
    reversedCredits: 0,
    rewardRatePercent: 10,
    rewardWindowMonths: 12,
    settlementDelayDays: 7,
    shareUrl: 'https://genfeed.ai/sign-up?ref=e2e-referral-code',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  return wrapInJsonApi(program, 'referral-program', program.id);
}

export function generateMockCreditsBreakdown(
  overrides: Partial<ICreditsBreakdown> = {},
): ICreditsBreakdown {
  return {
    credits: [],
    cycleTotal: 625,
    planLimit: 625,
    remainingPercent: 80,
    total: 500,
    ...overrides,
  };
}

/** SubscriptionsController lists resources, but returns credits as plain JSON. */
export function buildSubscriptionMockBody(
  url: string,
  subscription = generateMockSubscription(),
  creditsBreakdown = generateMockCreditsBreakdown(),
): unknown {
  const pathname = new URL(url, 'http://localhost').pathname
    .replace(/^\/v1(?=\/)/, '')
    .replace(/\/$/, '');

  if (pathname === '/subscriptions/current/credits') {
    return { data: creditsBreakdown, success: true };
  }

  if (pathname === '/subscriptions') {
    return wrapCollectionInJsonApi(
      [subscription],
      'subscription',
      subscription.id,
    );
  }

  if (/^\/organizations\/[^/]+\/subscription$/.test(pathname)) {
    return wrapInJsonApi(subscription, 'subscription', subscription.id);
  }

  return undefined;
}

export function buildEmptyElementsAggregatePayload() {
  const emptyCollection = (type: string) =>
    wrapCollectionInJsonApi([], type, type);

  return {
    data: {
      blacklists: emptyCollection('element-blacklists'),
      cameraMovements: emptyCollection('element-camera-movements'),
      cameras: emptyCollection('element-cameras'),
      lenses: emptyCollection('element-lenses'),
      lightings: emptyCollection('element-lightings'),
      moods: emptyCollection('element-moods'),
      scenes: emptyCollection('element-scenes'),
      sounds: emptyCollection('element-sounds'),
      styles: emptyCollection('element-styles'),
    },
  };
}

/** `isChoosingModels`: this person turned on "Choose models myself". */
export function buildProtectedAppBootstrapPayload({
  isChoosingModels = false,
}: {
  isChoosingModels?: boolean;
} = {}) {
  const currentUser = generateMockApiUser();
  return {
    access: {
      brandId: 'brand-1',
      creditsBalance: 500,
      hasEverHadCredits: true,
      isOnboardingCompleted: true,
      isSuperAdmin: true,
      lowCreditThreshold: 100,
      organizationId: 'mock-org-id-e2e-test',
      subscriptionStatus: 'active',
      subscriptionTier: 'pro',
      userId: 'mock-user-id-e2e-test',
    },
    brands: [generateMockBrand()],
    currentUser: {
      ...currentUser,
      settings: {
        ...(currentUser.settings as object),
        isAdvancedMode: isChoosingModels,
      },
    },
    fleetCapabilities: generateMockFleetCapabilities(),
    settings: generateMockOrganizationSettings(),
    streak: null,
  };
}

function buildInstallReadinessPayload() {
  return {
    access: {
      byokConfiguredProviders: ['openai'],
      byokEnabled: true,
      runtimeMode: 'byok',
      selectedMode: 'server',
      serverDefaultsReady: true,
    },
    authMode: 'better_auth',
    billingMode: 'oss_local',
    localTools: {
      anyDetected: true,
      claude: true,
      codex: true,
      detected: ['Claude Code', 'Codex'],
    },
    providers: {
      anyConfigured: true,
      configured: ['OpenAI'],
      fal: false,
      imageGenerationReady: true,
      openai: true,
      replicate: false,
      textGenerationReady: true,
    },
    ui: {
      showBilling: false,
      showCloudUpgradeCta: true,
      showCredits: false,
      showPricing: false,
    },
    workspace: {
      brandId: 'brand-1',
      hasBrand: true,
      hasOrganization: true,
      organizationId: 'mock-org-id-e2e-test',
    },
  };
}

function buildAnalyticsSummary() {
  return {
    avgEngagementRate: 4.2,
    clicks: 128,
    comments: 18,
    engagementRate: 4.2,
    engagements: 420,
    followers: 2400,
    impressions: 12_400,
    likes: 240,
    posts: 12,
    reach: 9_800,
    shares: 36,
    views: 18_200,
  };
}

function buildTimeSeriesPoints() {
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(Date.now() - (6 - index) * 86_400_000)
      .toISOString()
      .slice(0, 10);

    return {
      date,
      engagementRate: 3.5 + index * 0.1,
      engagements: 80 + index * 8,
      impressions: 1_000 + index * 120,
      platform: 'tiktok',
      posts: 1 + (index % 2),
      reach: 800 + index * 95,
      views: 1_500 + index * 150,
    };
  });
}

function buildMockTrend(overrides: Record<string, unknown> = {}) {
  return {
    category: 'creator_tools',
    createdAt: new Date().toISOString(),
    description: 'A reusable creative pattern for short-form content.',
    hashtags: ['#genfeed', '#creator'],
    id: 'mock-id',
    platform: 'tiktok',
    score: 82,
    status: 'active',
    title: 'Fast workflow demos',
    updatedAt: new Date().toISOString(),
    viralityScore: 82,
    ...overrides,
  };
}

// ----------------------------------------------------------------------------
// Route Handlers
// ----------------------------------------------------------------------------

function isCollectionResourceRequest(url: string, resource: string): boolean {
  try {
    const { pathname } = new URL(url);
    return pathname === `/v1/${resource}` || pathname.endsWith(`/${resource}`);
  } catch {
    return false;
  }
}

async function _handleAuthRoutes(route: Route): Promise<void> {
  const url = route.request().url();

  if (url.includes('/session')) {
    await route.fulfill({
      body: JSON.stringify({
        sessionId: 'mock-session-id',
        status: 'active',
        userId: 'mock-user-id-12345',
      }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/user')) {
    await route.fulfill({
      body: JSON.stringify(generateMockUser()),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify({ success: true }),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleOrganizationRoutes(route: Route): Promise<void> {
  const url = route.request().url();
  const subscriptionBody = buildSubscriptionMockBody(url);
  if (subscriptionBody !== undefined) {
    await route.fulfill({
      body: JSON.stringify(subscriptionBody),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // OrganizationsRelationshipsController serializes the mixed ingredient list.
  if (/\/organizations\/[^/]+\/ingredients\/?$/.test(new URL(url).pathname)) {
    await route.fulfill({
      body: JSON.stringify(
        wrapCollectionInJsonApi([], 'ingredient', 'ingredient'),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // Membership list: GET /organizations?mine=true (legacy /mine removed).
  if (
    url.includes('mine=true') ||
    url.endsWith('/mine') ||
    url.includes('/mine?')
  ) {
    // Bespoke projection (not JSON:API). OrganizationsService.getMyOrganizations
    // reads res.data as MyOrganizationSummary[] — a document-shaped fallback
    // makes `.filter` throw and the switcher shows "Failed to load organizations".
    await route.fulfill({
      body: JSON.stringify([
        {
          brand: { id: 'brand-1', label: 'Brand 1' },
          id: 'mock-org-id-e2e-test',
          isActive: true,
          isOwner: true,
          label: 'Test Organization',
          slug: 'test-org',
        },
      ]),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/streaks/me')) {
    await route.fulfill({
      body: JSON.stringify({
        badgeMilestones: [],
        currentStreak: 0,
        id: 'mock-streak-id',
        lastActivityDate: null,
        longestStreak: 0,
        milestoneHistory: [],
        milestoneStates: [],
        milestones: [],
        nextMilestone: null,
        status: 'idle',
        streakFreezes: 0,
        totalContentDays: 0,
      }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/switch/')) {
    await route.fulfill({
      body: JSON.stringify({
        brand: { id: 'brand-1', label: 'Brand 1' },
        organization: { id: 'mock-org-id-e2e-test', label: 'Organization' },
      }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // Collection POST /organizations (preferred) and legacy /create seed shape.
  if (
    route.request().method() === 'POST' &&
    (url.endsWith('/organizations') ||
      url.endsWith('/organizations/') ||
      url.endsWith('/create'))
  ) {
    await route.fulfill({
      body: JSON.stringify({
        brand: { id: 'brand-1', label: 'Brand 1' },
        organization: { id: 'mock-org-id-e2e-test', label: 'Organization' },
      }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/fleet-capabilities')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          generateMockFleetCapabilities(),
          'fleet-capabilities',
          'mock-fleet-capabilities',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // OrganizationsSettingsController.getByokAllProviders returns a raw array.
  if (/\/organizations\/[^/]+\/settings\/byok\/?(?:\?|$)/.test(url)) {
    const statuses: IByokProviderStatus[] = [];
    await route.fulfill({
      body: JSON.stringify(statuses),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/settings')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          generateMockOrganizationSettings(),
          'organization-settings',
          'mock-organization-settings',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/members')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapCollectionInJsonApi(
          [
            {
              joinedAt: new Date().toISOString(),
              role: 'admin',
              userId: 'mock-user-id-12345',
            },
          ],
          'members',
          'member',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  const organization = {
    ...generateMockOrganization({ id: 'mock-org-id-e2e-test' }),
    settings: generateMockOrganizationSettings(),
  };
  await route.fulfill({
    body: JSON.stringify(
      isCollectionResourceRequest(url, 'organizations')
        ? wrapCollectionInJsonApi(
            [organization],
            'organization',
            organization.id,
          )
        : wrapInJsonApi(organization, 'organization', organization.id),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleVideoRoutes(route: Route): Promise<void> {
  const url = route.request().url();
  const method = route.request().method();

  // Video generation - CRITICAL: Never call real AI
  if (method === 'POST' && isCollectionResourceRequest(url, 'videos')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          {
            ...generateMockIngredient('video'),
            progress: 0,
            status: 'processing',
          },
          'videos',
          'mock-video-new',
        ),
      ),
      contentType: 'application/json',
      status: 201,
    });
    return;
  }

  // Video operations (merge, upscale, etc.)
  if (method === 'POST') {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          generateMockIngredient('video'),
          'videos',
          'mock-video-processed',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // GET single video
  if (method === 'GET' && url.match(/\/videos\/[^/]+$/)) {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          generateMockIngredient('video'),
          'videos',
          'mock-video-single',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // GET video list
  await route.fulfill({
    body: JSON.stringify(
      wrapCollectionInJsonApi(
        [
          generateMockIngredient('video'),
          generateMockIngredient('video'),
          generateMockIngredient('video'),
        ],
        'videos',
        'mock-video',
      ),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleImageRoutes(route: Route): Promise<void> {
  const url = route.request().url();
  const method = route.request().method();

  // Image generation - CRITICAL: Never call real AI
  if (method === 'POST' && isCollectionResourceRequest(url, 'images')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          {
            ...generateMockIngredient('image'),
            status: 'processing',
          },
          'images',
          'mock-image-new',
        ),
      ),
      contentType: 'application/json',
      status: 201,
    });
    return;
  }

  // Image operations (upscale, reframe, split)
  if (method === 'POST') {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          generateMockIngredient('image'),
          'images',
          'mock-image-processed',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // GET single image
  if (method === 'GET' && url.match(/\/images\/[^/]+$/)) {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          generateMockIngredient('image'),
          'images',
          'mock-image-single',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // GET image list
  await route.fulfill({
    body: JSON.stringify(
      wrapCollectionInJsonApi(
        [
          generateMockIngredient('image'),
          generateMockIngredient('image'),
          generateMockIngredient('image'),
        ],
        'images',
        'mock-image',
      ),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleMusicRoutes(route: Route): Promise<void> {
  const method = route.request().method();

  if (method === 'POST') {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          {
            ...generateMockIngredient('music'),
            status: 'processing',
          },
          'musics',
          'mock-music-new',
        ),
      ),
      contentType: 'application/json',
      status: 201,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify(
      wrapCollectionInJsonApi(
        [generateMockIngredient('music'), generateMockIngredient('music')],
        'musics',
        'mock-music',
      ),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleAvatarRoutes(route: Route): Promise<void> {
  const method = route.request().method();

  if (method === 'POST') {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          {
            ...generateMockIngredient('avatar'),
            status: 'processing',
          },
          'avatars',
          'mock-avatar-new',
        ),
      ),
      contentType: 'application/json',
      status: 201,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify(
      wrapCollectionInJsonApi(
        [generateMockIngredient('avatar'), generateMockIngredient('avatar')],
        'avatars',
        'mock-avatar',
      ),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleBillingRoutes(route: Route): Promise<void> {
  const url = route.request().url();

  // SubscriptionsController returns this admin list as plain JSON, not JSON:API.
  if (url.includes('/subscriptions/admin/credit-usage')) {
    const creditUsage: OrganizationCreditUsageResponse = {
      data: [],
      limit: 20,
      page: 1,
      success: true,
      totalDocs: 0,
      totalPages: 0,
    };
    await route.fulfill({
      body: JSON.stringify(creditUsage),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  const subscriptionBody = buildSubscriptionMockBody(url);
  if (subscriptionBody !== undefined) {
    await route.fulfill({
      body: JSON.stringify(subscriptionBody),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/topbar-balances')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          {
            generatedAt: new Date().toISOString(),
            segments: [
              {
                balance: 500,
                currencyOrUnit: 'credits',
                label: 'Genfeed',
                lastSyncedAt: new Date().toISOString(),
                provider: 'genfeed',
                status: 'available',
              },
            ],
          },
          'topbar-balances',
          'topbar-balances',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/credits')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          {
            available: 500,
            total: 625,
            used: 125,
          },
          'credits',
          'mock-credits',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/invoices')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapCollectionInJsonApi(
          [
            {
              amount: 2999,
              date: new Date().toISOString(),
              id: 'inv_001',
              status: 'paid',
            },
          ],
          'invoices',
          'mock-invoice',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // Default billing response
  await route.fulfill({
    body: JSON.stringify({ success: true }),
    contentType: 'application/json',
    status: 200,
  });
}

/** The connected X account whose detail page shows the X activity report. */
const MOCK_X_ACCOUNT_ID = 'mock-x-id';

function createMockXGrowthReport(credentialId: string): IXGrowthReport {
  const observed = (value: number) => ({
    availability: AnalyticsMetricAvailability.OBSERVED,
    value,
  });
  return {
    activity: {
      isTruncated: false,
      rows: [
        {
          approval: null,
          collectionMessage: null,
          collectionState: TargetAnalyticsCollectionState.READY,
          externalId: 'x-1',
          isStale: false,
          kind: 'quote',
          metricState: 'observed',
          metrics: {
            comments: observed(1),
            likes: observed(2),
            saves: observed(0),
            shares: observed(1),
            views: observed(120),
          },
          postId: 'mock-post-1',
          publishedAt: '2026-10-03T10:00:00.000Z',
          sampleUpdatedAt: '2026-10-06T10:00:00.000Z',
          sendReceipt: {
            externalId: 'x-1',
            publishedAt: '2026-10-03T10:00:00.000Z',
            url: 'https://x.com/mock/status/1',
          },
          text: 'Mock quote publication',
          url: 'https://x.com/mock/status/1',
        },
        {
          approval: null,
          collectionMessage: null,
          collectionState: TargetAnalyticsCollectionState.UNAVAILABLE,
          externalId: null,
          isStale: false,
          kind: 'reply',
          metricState: 'unavailable',
          metrics: null,
          postId: 'mock-post-2',
          publishedAt: '2026-10-04T10:00:00.000Z',
          sampleUpdatedAt: null,
          sendReceipt: null,
          text: 'Mock reply publication',
          url: null,
        },
      ],
      summary: {
        byKind: { post: 0, quote: 1, reply: 1, unknown: 0 },
        rowsWithObservedViews: 1,
        rowsWithStaleMetrics: 0,
        totalRows: 2,
        totalViews: 120,
      },
    },
    directConversions: { reason: 'unavailable', state: 'unavailable' },
    generatedAt: '2026-10-27T12:00:00.000Z',
    growth: {
      delta: 50,
      endDate: '2026-10-07',
      endFollowers: 1050,
      maxGapDays: 2,
      observedDays: 4,
      periodDays: 7,
      relationship: 'correlation',
      resets: [],
      startDate: '2026-10-01',
      startFollowers: 1000,
      state: 'observed',
    },
    period: {
      from: '2026-10-01T00:00:00.000Z',
      to: '2026-10-07T23:59:59.999Z',
    },
    profileTraffic: { reason: 'unavailable', state: 'unavailable' },
    scope: {
      brandId: 'brand-1',
      credentialId,
      handle: 'mock',
      organizationId: 'org-1',
    },
    scopeKey: `org-1|brand-1|${credentialId}`,
  };
}

function createMockAccountAnalytics(credentialId: string): IAccountAnalytics {
  return {
    coverage: 1,
    evaluation: null,
    freshnessHours: 2,
    identity: {
      brandId: 'brand-1',
      brandLabel: 'Brand 1',
      connectedAt: null,
      credentialId,
      externalAvatar: null,
      externalHandle: '@mock',
      externalId: null,
      externalName: 'Mock account',
      firstPublishedAt: null,
      firstTrackedAt: null,
      isConnected: true,
      label: 'Mock account',
      manageHref: `${APP_ROUTES.SETTINGS.PROFILE}&credential=${credentialId}`,
      platform:
        credentialId === MOCK_X_ACCOUNT_ID ? Platform.TWITTER : Platform.TIKTOK,
    },
    metrics: [
      {
        availability: AnalyticsMetricAvailability.OBSERVED,
        change: 1200,
        lifetime: 18_200,
        metric: AnalyticsMetric.VIEWS,
      },
    ],
    publishedPosts: 12,
  };
}

export function buildAnalyticsPeriodOverview(
  overrides: Partial<IAnalyticsPeriodOverview> = {},
) {
  return wrapInJsonApi<IAnalyticsPeriodOverview>(
    {
      totalPosts: 0,
      totalViews: 0,
      totalEngagement: 0,
      totalImpressions: null,
      avgEngagementRate: 0,
      eligibleDestinations: 0,
      coveredDestinations: 0,
      viewDestinations: 0,
      publishedDestinations: 0,
      growth: { engagement: 0, posts: 0, views: 0 },
      measurementTimezone: 'UTC',
      ...overrides,
    },
    'analytics-overview',
    'mock-period-overview',
  );
}

async function handleAnalyticsRoutes(route: Route): Promise<void> {
  const url = route.request().url();

  if (url.includes('/activities')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapCollectionInJsonApi(
          [
            {
              createdAt: new Date().toISOString(),
              isRead: false,
              key: ActivityKey.VIDEO_GENERATED,
              source: 'video-generate',
              value: '',
            },
            {
              createdAt: new Date(Date.now() - 3600000).toISOString(),
              isRead: true,
              key: ActivityKey.IMAGE_GENERATED,
              source: 'image-generate',
              value: '',
            },
          ],
          'activities',
          'mock-activity',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/stats')) {
    await route.fulfill({
      body: JSON.stringify({
        data: {
          creditsUsed: 250,
          imagesGenerated: 156,
          storageUsed: 1024 * 1024 * 500, // 500MB
          videosGenerated: 42,
        },
      }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // AnalyticsController serializes platform rows as a collection.
  if (new URL(url).pathname.endsWith('/analytics/platforms')) {
    await route.fulfill({ json: { data: [] } });
    return;
  }

  if (url.includes('/leaderboard') || url.includes('/top')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapCollectionInJsonApi([], 'analytics-leaderboard', 'leaderboard'),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  const { pathname } = new URL(url);

  if (pathname.endsWith('/analytics/overview')) {
    await route.fulfill({ json: buildAnalyticsPeriodOverview() });
    return;
  }

  if (pathname.endsWith('/analytics/brands')) {
    // The API always sends period totals beside the page of brands.
    const totals: IEntityStatsTotals = {
      growth: 0,
      totalEngagement: 0,
      totalPosts: 0,
      totalViews: 0,
    };
    const brands = {
      data: [],
      pagination: { limit: 64, page: 1, total: 0, totalPages: 1 },
      totals,
    };
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(brands, 'analytics-brand-stats', 'mock-brand-stats'),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  const xGrowthReportMatch = pathname.match(
    /\/analytics\/accounts\/([^/]+)\/x-growth-report$/,
  );
  if (xGrowthReportMatch) {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          createMockXGrowthReport(xGrowthReportMatch[1]),
          'x-growth-report',
          xGrowthReportMatch[1],
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  const accountDetailMatch = pathname.match(/\/analytics\/accounts\/([^/]+)$/);
  if (accountDetailMatch) {
    const credentialId = accountDetailMatch[1];
    const detail: IAccountAnalyticsDetail = {
      ...createMockAccountAnalytics(credentialId),
      growth: [],
      series: [],
      topPosts: [],
    };
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(detail, 'account-analytics-detail', credentialId),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (pathname.endsWith('/analytics/accounts')) {
    const list: IAccountAnalyticsList = {
      accounts: [createMockAccountAnalytics('mock-id')],
      limit: 50,
      page: 1,
      total: 1,
      totalPages: 1,
      unattributedPostCount: 0,
    };
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(list, 'account-analytics-list', 'mock-account-list'),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (pathname.endsWith('/analytics/business')) {
    const business = {
      comparisons: {
        cashInVsUsageValue: { cashIn: 0, usageValue: 0 },
        outstandingPrepaid: 0,
        soldVsConsumed: { consumed: 0, sold: 0 },
      },
      credits: {
        consumed: 0,
        dailyConsumedSeries: [],
        dailySoldSeries: [],
        sold: 0,
        wowGrowth: 0,
      },
      ingredients: {
        categoryBreakdown: [],
        dailySeries: [],
        last30d: 0,
        last7d: 0,
        today: 0,
        wowGrowth: 0,
      },
      leaders: { byCredits: [], byIngredients: [], byRevenue: [] },
      projections: {
        creditsNext30d: null,
        ingredientsNext30d: null,
        insufficientData: true,
        isEstimate: true,
        revenueNext30d: null,
      },
      revenue: {
        dailySeries: [],
        last30d: 0,
        last7d: 0,
        mtd: 0,
        today: 0,
        wowGrowth: 0,
      },
    };
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          business,
          'business-analytics',
          'mock-business-analytics',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify({ data: {} }),
    contentType: 'application/json',
    status: 200,
  });
}

async function handlePromptRoutes(route: Route): Promise<void> {
  const method = route.request().method();

  if (method === 'POST') {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          {
            id: 'mock-prompt-new',
            optimizedText:
              'A breathtaking cinematic sunset over a calm ocean, golden hour lighting',
            status: 'completed',
            text: 'A beautiful sunset over the ocean',
          },
          'prompts',
          'mock-prompt-new',
        ),
      ),
      contentType: 'application/json',
      status: 201,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify(
      wrapCollectionInJsonApi(
        [
          { id: 'prompt-1', status: 'completed', text: 'Test prompt 1' },
          { id: 'prompt-2', status: 'completed', text: 'Test prompt 2' },
        ],
        'prompts',
        'mock-prompt',
      ),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleTrainingRoutes(route: Route): Promise<void> {
  const method = route.request().method();

  // Training creation - CRITICAL: Never start real training
  if (method === 'POST') {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          {
            estimatedTime: 300,
            id: 'mock-training-new',
            progress: 0,
            status: 'queued',
          },
          'trainings',
          'mock-training-new',
        ),
      ),
      contentType: 'application/json',
      status: 201,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify(
      wrapCollectionInJsonApi(
        [
          {
            id: 'training-1',
            modelUrl: 'https://cdn.genfeed.ai/models/mock-model.safetensors',
            progress: 100,
            status: 'completed',
          },
        ],
        'trainings',
        'mock-training',
      ),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleSettingsRoutes(route: Route): Promise<void> {
  const method = route.request().method();

  if (method === 'PATCH' || method === 'PUT') {
    await route.fulfill({
      body: JSON.stringify({ success: true }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify(
      wrapInJsonApi(
        {
          language: 'en',
          notifications: true,
          theme: 'dark',
          timezone: 'UTC',
        },
        'settings',
        'mock-settings',
      ),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

// ----------------------------------------------------------------------------
// Main API Mock Setup
// ----------------------------------------------------------------------------

/**
 * Sets up comprehensive API mocking for E2E tests
 *
 * CRITICAL: This function MUST be called before any test that might trigger API calls.
 * It ensures that no real backend operations occur, preventing:
 * - AI generation (video, image, music, avatar)
 * - Billing operations (charges, subscription changes)
 * - External service calls (Stripe, ElevenLabs, HeyGen, etc.)
 *
 * @param page - Playwright Page instance
 * @param customMocks - Optional custom mock handlers to override defaults
 */
/**
 * Handles user/me endpoint — returns a fully-populated mock user.
 * isOnboardingCompleted: true prevents OnboardingGuard redirect.
 */
async function handleUserMeRoute(route: Route): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(
      wrapInJsonApi(generateMockApiUser(), 'users', 'mock-user-id-e2e-test'),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleUserMeBrandsRoute(route: Route): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(
      wrapCollectionInJsonApi([generateMockBrand()], 'brands', 'mock-brand'),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleUserMeOrganizationsRoute(route: Route): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(
      wrapCollectionInJsonApi(
        [
          generateMockOrganization({
            id: 'mock-org-id-e2e-test',
            name: 'Test Organization',
            slug: 'test-org',
          }),
        ],
        'organizations',
        'mock-organization',
      ),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleBrandsRoute(route: Route): Promise<void> {
  const url = route.request().url();
  const method = route.request().method();
  const brand = {
    ...generateMockBrand(),
    handle: 'brand-1',
    primaryColor: '#111827',
  };

  const { pathname, searchParams } = new URL(url);
  // Newsletter reports have their own payload, even under the brand analytics route matcher.
  if (method === 'GET' && /\/brands\/[^/]+\/newsletter\//.test(pathname)) {
    await route.fulfill({ json: buildUnhandledApiMockBody(url) });
    return;
  }

  if (method === 'GET' && url.includes('/analytics/timeseries')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapCollectionInJsonApi(
          buildTimeSeriesPoints(),
          'analytics-timeseries',
          'brand-timeseries',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (method === 'GET' && url.includes('/analytics')) {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(buildAnalyticsSummary(), 'analytics', 'brand-analytics'),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (method === 'GET' && /\/brands\/[^/]+\/agent-context\/?$/.test(pathname)) {
    const snapshot: IAgentBrandContextSnapshot = {
      brandId: brand.id,
      brandName: brand.name,
      budget: {
        capChars: 12_000,
        isTrimmed: false,
        trimmedSections: [],
        untrimmedChars: 0,
        usedChars: 0,
      },
      generatedAt: new Date().toISOString(),
      id: brand.id,
      layerStatus: [],
      layers: {
        identity: { name: brand.name },
        knowledge: [],
        patterns: [],
        performanceInsights: [],
        prompting: { conversationStarters: [], seeds: [] },
        recentPosts: [],
      },
      layersUsed: [],
      memories: [],
      memoryPrompt: '',
      model: { creditsPerRound: 1, key: 'mock-model' },
      query: searchParams.get('query') ?? '',
      skills: [],
      systemPrompt: '',
    };
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(snapshot, 'agent-brand-context', brand.id),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (
    method === 'GET' &&
    /\/brands\/[^/]+\/memory\/insights\/?$/.test(pathname)
  ) {
    const insights: IBrandMemoryInsight[] = [];
    await route.fulfill({
      body: JSON.stringify(
        wrapCollectionInJsonApi(insights, 'brand-memory-insight', 'insight'),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // ExpertPathController returns raw bodies, not JSON:API.
  if (
    method === 'GET' &&
    /\/brands\/[^/]+\/expert-path\/first-system\/?$/.test(pathname)
  ) {
    await route.fulfill({
      body: JSON.stringify({ items: null, plan: null }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (method === 'GET' && /\/brands\/[^/]+\/expert-path\/?$/.test(pathname)) {
    const status: IExpertPathStatus = {
      brandId: brand.id,
      corpus: { isComplete: false, readySourceCount: 0, sourceCount: 0 },
      firstSystem: {
        readiness: {
          creditCost: EXPERT_FIRST_SYSTEM_CREDIT_COST,
          isReady: false,
          isUsingInterviewPlatforms: false,
          missing: ['positioning', 'corpus'],
          platforms: [],
        },
        status: 'none',
      },
      isExpert: false,
      positioning: { answeredCount: 0, isComplete: false, totalCount: 0 },
      publishApproval: { isRequired: true },
    };
    await route.fulfill({
      body: JSON.stringify(status),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // BrandInterviewController returns raw bodies, not JSON:API.
  if (
    method === 'GET' &&
    /\/brands\/[^/]+\/interview\/active\/?$/.test(pathname)
  ) {
    await route.fulfill({
      body: 'null',
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (method === 'POST' && /\/brands\/[^/]+\/interview\/?$/.test(pathname)) {
    const started: IBrandInterviewStartResult = {
      answeredFields: {},
      brandId: brand.id,
      completenessScore: 0,
      creditsCharged: 0,
      currentQuestion: null,
      interviewId: 'mock-interview-id',
      isExpertPositioning: true,
      progress: { answeredFields: 0, percentComplete: 0, totalFields: 0 },
      status: BrandInterviewStatus.IN_PROGRESS,
      steps: [],
    };
    await route.fulfill({
      body: JSON.stringify(started),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (method === 'GET' && /\/brands\/[^/?]+/.test(url)) {
    await route.fulfill({
      body: JSON.stringify(wrapInJsonApi(brand, 'brands', brand.id)),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (method === 'GET') {
    await route.fulfill({
      body: JSON.stringify(wrapCollectionInJsonApi([brand], 'brands', 'brand')),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify(wrapInJsonApi(brand, 'brands', brand.id)),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleTasksRoute(route: Route): Promise<void> {
  const request = route.request();
  const { pathname } = new URL(request.url());

  // Inbox read state is one resource. The empty task collection below
  // deserializes to an array, which the inbox treats as loaded state and
  // then crashes while reading `reads`.
  if (/\/tasks\/inbox\/read-(?:state|all)\/?$/.test(pathname)) {
    await route.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          { reads: [], unreadCount: 0 },
          'workspace-inbox-read',
          'workspace-inbox-read',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  // A single task the spec did not mock does not exist: the real controller
  // answers 404 to reads and updates, which the detail page renders as
  // "not found".
  if (
    ['GET', 'PATCH'].includes(request.method()) &&
    /\/tasks\/(?:by-identifier\/)?[^/]+\/?$/.test(pathname)
  ) {
    await route.fulfill({
      body: JSON.stringify({
        errors: [
          { detail: 'Task not found', status: '404', title: 'Not Found' },
        ],
      }),
      contentType: 'application/json',
      status: 404,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify(wrapCollectionInJsonApi([], 'task', 'task')),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleNewslettersRoute(route: Route): Promise<void> {
  const request = route.request();
  const { pathname } = new URL(request.url());

  // NewslettersController.findOne and /context use findOneScoped: an
  // unmocked id is a 404, which the editor renders as "not found".
  if (
    request.method() === 'GET' &&
    /\/newsletters\/[^/]+(?:\/context)?\/?$/.test(pathname)
  ) {
    await route.fulfill({
      body: JSON.stringify({
        errors: [
          { detail: 'Newsletter not found', status: '404', title: 'Not Found' },
        ],
      }),
      contentType: 'application/json',
      status: 404,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify(buildUnhandledApiMockBody(request.url())),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleTemplatesRoute(route: Route): Promise<void> {
  const request = route.request();
  const { pathname } = new URL(request.url());

  // TemplatesController.findOne uses findOrThrow: an unmocked id is a 404,
  // which the detail page handles by returning to the list.
  if (request.method() === 'GET' && /\/templates\/[^/]+\/?$/.test(pathname)) {
    await route.fulfill({
      body: JSON.stringify({
        errors: [
          { detail: 'Template not found', status: '404', title: 'Not Found' },
        ],
      }),
      contentType: 'application/json',
      status: 404,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify(wrapCollectionInJsonApi([], 'templates', 'template')),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleOnboardingRoute(route: Route): Promise<void> {
  const url = route.request().url();

  if (url.includes('/install-readiness')) {
    await route.fulfill({
      body: JSON.stringify(buildInstallReadinessPayload()),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (
    url.includes('/complete-funnel') ||
    url.includes('/account-type') ||
    url.includes('/brand-setup') ||
    url.includes('/brand-name') ||
    url.includes('/skip')
  ) {
    await route.fulfill({
      body: JSON.stringify({ message: 'ok', success: true }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify({ message: 'ok', success: true }),
    contentType: 'application/json',
    status: 200,
  });
}

async function handleTrendsRoute(route: Route): Promise<void> {
  const url = route.request().url();
  const method = route.request().method();

  if (method === 'POST') {
    await route.fulfill({
      body: JSON.stringify({ count: 1, message: 'refreshed', success: true }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/discovery')) {
    await route.fulfill({
      body: JSON.stringify({
        summary: {
          connectedPlatforms: ['tiktok'],
          lockedPlatforms: [],
          totalTrends: 1,
        },
        trends: [buildMockTrend()],
      }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/content')) {
    const content = {
      items: [
        {
          contentRank: 1,
          contentType: 'video',
          id: 'trend-content-1',
          matchedTrends: ['workflow'],
          mediaUrl: 'https://cdn.genfeed.ai/mock/trends/demo.mp4',
          platform: Platform.TIKTOK,
          requiresAuth: false,
          sourcePreviewState: 'live',
          sourceUrl: 'https://example.com/trend-content-1',
          title: 'Workflow demo clip',
          trendId: 'mock-id',
          trendMentions: 1200,
          trendTopic: 'workflow',
          trendViralityScore: 88,
        },
      ],
      summary: {
        connectedPlatforms: [Platform.TIKTOK],
        lockedPlatforms: [],
        totalItems: 1,
        totalTrends: 1,
      },
    };
    await route.fulfill({
      body: JSON.stringify(content),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/videos')) {
    await route.fulfill({
      body: JSON.stringify({
        videos: [
          {
            id: 'trend-video-1',
            platform: 'tiktok',
            title: 'Workflow demo',
            viralScore: 88,
          },
        ],
      }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/leaderboard')) {
    await route.fulfill({
      body: JSON.stringify({ leaderboard: [buildMockTrend()] }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/hashtags')) {
    const hashtags: ITrendHashtag[] = [
      {
        growthRate: 12,
        hashtag: 'genfeed',
        id: 'hashtag-1',
        platform: Platform.TIKTOK,
        postCount: 1200,
        relatedHashtags: [],
        viewCount: 54_000,
        viralityScore: 82,
      },
    ];
    await route.fulfill({
      body: JSON.stringify({
        hashtags,
        summary: {
          avgViralityScore: 82,
          platforms: [Platform.TIKTOK],
          totalHashtags: 1,
        },
      }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/sounds')) {
    const sounds: ITrendSound[] = [
      {
        growthRate: 8,
        id: 'sound-1',
        platform: Platform.TIKTOK,
        soundId: 'sound-1',
        soundName: 'Demo sound',
        usageCount: 1200,
        viralityScore: 70,
      },
    ];
    await route.fulfill({
      body: JSON.stringify({
        sounds,
        summary: { avgViralityScore: 70, totalSounds: 1, totalUsage: 1200 },
      }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.includes('/trends/corpus/health')) {
    const health = {
      generatedAt: new Date().toISOString(),
      providerFailures: [],
      segments: [],
      status: 'empty',
      summary: {
        activeTrends: 1,
        failingProviders: 0,
        freshSegments: 0,
        platforms: [Platform.TIKTOK],
        referenceRecords: 0,
        staleSegments: 0,
        totalSegments: 0,
      },
    };
    await route.fulfill({
      body: JSON.stringify(health),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.match(/\/trends\/[^/?]+\/sources/)) {
    await route.fulfill({
      body: JSON.stringify({
        items: [
          {
            id: 'source-1',
            platform: 'tiktok',
            title: 'Source clip',
            url: 'https://example.com/source',
          },
        ],
      }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  if (url.match(/\/trends\/[^/?]+/)) {
    await route.fulfill({
      body: JSON.stringify({
        content: {
          examples: [],
          hooks: ['Show the before, then the workflow'],
        },
        related: [],
        sources: [],
        trend: buildMockTrend(),
      }),
      contentType: 'application/json',
      status: 200,
    });
    return;
  }

  await route.fulfill({
    body: JSON.stringify(
      wrapCollectionInJsonApi([buildMockTrend()], 'trends', 'trend'),
    ),
    contentType: 'application/json',
    status: 200,
  });
}

function normalizeCostReportBoundary(value: string, endOfDay: boolean): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
  }
  return new Date(value);
}

/**
 * Catch-all body for unmocked API URLs.
 *
 * Most collection endpoints are JSON:API `{ data: [] }`. A few production
 * routes return a bare array; wrapping those as a document makes the client
 * call `.map` on an object and the page never paints.
 */
export function buildUnhandledApiMockBody(url: string): unknown {
  const subscriptionBody = buildSubscriptionMockBody(url);
  if (subscriptionBody !== undefined) {
    return subscriptionBody;
  }
  const parsedUrl = new URL(url, 'http://localhost');
  // The shell stays on its outage screen until this answers with real flags.
  if (/^(?:\/v1)?\/public\/platform-flags\/?$/.test(parsedUrl.pathname)) {
    return DEFAULT_PLATFORM_FLAGS;
  }
  if (/^(?:\/v1)?\/referrals\/me\/?$/.test(parsedUrl.pathname)) {
    return buildReferralProgramMockBody();
  }
  // BillingAccountsController.getCurrent serializes one resource and always
  // sets `capabilities`. This is what a member without a billing role reads.
  if (/^(?:\/v1)?\/billing-accounts\/current\/?$/.test(parsedUrl.pathname)) {
    const view: Omit<IBillingAccountOwnOrganizationView, 'id'> = {
      budgetPolicy: null,
      callerRole: null,
      capabilities: {
        canCheckout: false,
        canDetachOrganization: false,
        canLinkOrganization: false,
        canManageBudgets: false,
        canManageMembers: false,
        canOpenPortal: false,
      },
      isLinked: true,
      kind: 'organization',
      monthlyBudgetCredits: null,
      organizationId: 'mock-org-id-e2e-test',
      usage: 0,
    };
    return wrapInJsonApi(view, 'billing-account', 'mock-billing-account');
  }
  // Settings → Personal reads one overview object, not a JSON:API collection.
  if (/^(?:\/v1)?\/bot-account-links\/?$/.test(parsedUrl.pathname)) {
    return {
      connectableAccounts: [],
      links: [],
      startablePlatforms: [],
    } satisfies IBotAccountLinkOverview;
  }
  if (/^(?:\/v1)?\/tracking\/results\/?$/.test(parsedUrl.pathname)) {
    return {
      campaigns: [],
      clicksByDate: [],
      platforms: [],
      posts: [],
      referrers: [],
      totals: { clicks: 0, uniqueClicks: 0 },
    } satisfies LinkResults;
  }
  // Newsletter singleton endpoints use reports/raw data or one JSON:API
  // resource. A collection fallback is not the API's empty response contract.
  const newsletter = parsedUrl.pathname.match(
    /^(?:\/v1)?\/brands\/([^/]+)\/newsletter\/(analytics|settings|usage|subscribers\/stats)\/?$/,
  );
  if (newsletter) {
    const brandId = decodeURIComponent(newsletter[1]);
    switch (newsletter[2]) {
      case 'analytics': {
        const to = parsedUrl.searchParams.get('to') ?? new Date().toISOString();
        const from = parsedUrl.searchParams.get('from') ?? to;
        const data: INewsletterAnalytics = {
          from,
          to,
          sends: [],
          growth: [],
          topLinks: [],
          sources: [],
          recentActivity: [],
          totals: {
            subscribers: 0,
            activeSubscribers: 0,
            sends: 0,
            sent: 0,
            delivered: 0,
            uniqueOpens: 0,
            uniqueClicks: 0,
            unsubscribed: 0,
            bounced: 0,
            complained: 0,
            openRate: 0,
            clickRate: 0,
          },
        };
        return { data };
      }
      case 'settings': {
        const settings: INewsletterSettings = {
          brandId,
          senderName: null,
          replyTo: null,
          postalAddress: null,
          footerText: null,
          isWelcomeEnabled: false,
          welcomeSubject: null,
          welcomeBody: null,
          isAttributionEnabled: true,
          paidPriceCredits: null,
        };
        return wrapInJsonApi(settings, 'newsletter-settings', brandId);
      }
      case 'usage': {
        const data: INewsletterUsage = {
          plan: 'unlimited',
          subscribers: 0,
          subscriberLimit: null,
          emailsThisMonth: 0,
          emailLimit: null,
        };
        return { data };
      }
      case 'subscribers/stats': {
        const data: IBrandSubscriberStats = {
          total: 0,
          active: 0,
          pending: 0,
          unsubscribed: 0,
          bounced: 0,
          complained: 0,
        };
        return { data };
      }
    }
  }
  // The prompt slot report is one object, not a collection, so the empty
  // list below would crash its renderer.
  if (
    /^(?:\/v1)?\/admin\/content-learning\/prompt-slots\/?$/.test(
      parsedUrl.pathname,
    )
  ) {
    return {
      data: {
        groups: [],
        isPooled: false,
        isTruncated: false,
        organizationIds: [],
        postCount: 0,
        skipped: { noPrompt: 0, noSlots: 0, noValidReward: 0 },
      },
    };
  }
  if (
    parsedUrl.pathname === '/v1/costs/summary' ||
    parsedUrl.pathname === '/costs/summary'
  ) {
    const requestedTo = parsedUrl.searchParams.get('to');
    const requestedFrom = parsedUrl.searchParams.get('from');
    const to = requestedTo
      ? normalizeCostReportBoundary(requestedTo, true)
      : new Date();
    const from = requestedFrom
      ? normalizeCostReportBoundary(requestedFrom, false)
      : new Date(to.getTime() - 30 * 86_400_000);
    const summary: ICostReportSummary = {
      byBrand: [],
      daily: [],
      from: from.toISOString(),
      to: to.toISOString(),
      total: {
        byokCount: 0,
        creditsUsed: 0,
        generationCount: 0,
        llmCount: 0,
        mediaCount: 0,
        providerCostMicros: 0,
        providerCostUsd: 0,
      },
    };
    return wrapInJsonApi(summary, 'cost-report-summary', 'mock-cost-summary');
  }

  if (parsedUrl.pathname.endsWith('/admin/system-notifications')) {
    const overview: ISystemNotificationOverview = {
      configuration: {
        enabled: false,
        eventTypes: [],
        recordingEnabled: false,
        transportConfigured: false,
      },
      deliveries: [],
      destinations: [],
      id: 'mock-system-notifications',
      observedSignups: 0,
      signupObservationStart: null,
    };
    return wrapInJsonApi(
      overview,
      'system-notification-overview',
      'mock-system-notifications',
    );
  }

  if (url.includes('/v1/health') || /\/health(?:\?|$)/.test(url)) {
    return { status: 'ok' };
  }

  if (url.includes('/system/db-mode')) {
    return { mode: 'development' };
  }

  if (
    /\/agent\/threads\/[^/?]+\/work-objects(?:\/[^/?]+\/actions)?(?:\?|$)/.test(
      url,
    )
  ) {
    return { workObjects: [], sessionAssets: [] };
  }

  if (url.includes('/mentions')) {
    return { mentions: [] };
  }

  // CredentialsPublishingController returns these as raw arrays, not JSON:API.
  if (
    url.includes('/account-health') ||
    url.includes('/publishing-readiness')
  ) {
    return [];
  }

  const { pathname, searchParams } = parsedUrl;

  // SystemEmailsController.list and OutreachCampaignTargetsController return
  // raw arrays, not JSON:API.
  if (
    /\/admin\/system-emails\/?$/.test(pathname) ||
    /\/outreach-campaigns\/[^/]+\/targets\/?$/.test(pathname)
  ) {
    return [];
  }

  if (/\/admin\/system-emails\/performance\/?$/.test(pathname)) {
    const now = new Date().toISOString();
    const report: Omit<IEmailPerformanceReport, 'id'> = {
      asOf: now,
      from: searchParams.get('from') ?? now,
      rows: [],
      to: searchParams.get('to') ?? now,
    };
    return wrapInJsonApi(report, 'email-performance', 'mock-email-performance');
  }

  if (/\/admin\/unit-economics\/?$/.test(pathname)) {
    const now = new Date().toISOString();
    const report: IUnitEconomicsReport = {
      from: searchParams.get('from') ?? now,
      organizationId: searchParams.get('organizationId'),
      organizationLabel: null,
      pagination: { limit: 25, page: 1, pages: 0, total: 0 },
      rows: [],
      to: searchParams.get('to') ?? now,
      totals: {
        agentChatCredits: 0,
        agentTurns: 0,
        generationCredits: 0,
        grossMarginPercent: null,
        grossMarginUsd: 0,
        llmProviderCostUsd: 0,
        mediaProviderCostUsd: 0,
        revenueUsd: 0,
      },
    };
    return wrapInJsonApi(
      report,
      'unit-economics-report',
      'mock-unit-economics',
    );
  }

  if (
    /\/admin\/economics\/(overview|revenue|costs|coverage)\/?$/.test(pathname)
  ) {
    const kind = pathname.replace(/\/$/, '').split('/').pop() ?? 'overview';
    const day = (searchParams.get('to') ?? new Date().toISOString()).slice(
      0,
      10,
    );
    const totals = {
      activeOrganizations: 0,
      creditsConsumed: 0,
      creditValueUsd: 0,
      creditsPurchased: null,
      grossMarginPercent: null,
      grossMarginUsd: 0,
      llmCalls: 0,
      llmCostUsd: 0,
      mediaCostUsd: 0,
      mediaGenerations: 0,
      payingOrganizations: 0,
      pricingMarginPercent: null,
      pricingMarginUsd: 0,
      providerCostUsd: 0,
      revenueEvents: 0,
      revenueUsd: 0,
    };
    const reports: Record<string, object> = {
      costs: {
        daily: [],
        from: day,
        mediaCategories: [],
        models: [],
        to: day,
        totals: {
          byokCalls: 0,
          costPerGenerationUsd: null,
          generationCreditValueUsd: 0,
          llmCalls: 0,
          llmCostPerCompletionUsd: null,
          llmCostUsd: 0,
          marginPerGenerationUsd: null,
          mediaChargedGenerations: 0,
          mediaCostUsd: 0,
          mediaGenerations: 0,
          mediaPricedGenerations: 0,
          nonByokCalls: 0,
          providerCostUsd: 0,
          topModelsCostSharePercent: null,
          unpricedCalls: 0,
          unpricedSharePercent: null,
        },
      },
      coverage: { from: day, ledgers: [], operations: [], to: day },
      overview: {
        daily: [],
        from: day,
        previousFrom: day,
        previousTo: day,
        previousTotals: totals,
        to: day,
        totals,
      },
      revenue: {
        daily: [],
        from: day,
        latestEvents: [],
        latestEventsLimit: 50,
        ledgerStartedAt: null,
        nonUsdEvents: 0,
        sources: [],
        to: day,
        topOrganizations: [],
        totals: {
          averageRevenuePerEventUsd: 0,
          events: 0,
          payingOrganizations: 0,
          processingFeesUsd: 0,
          refundsAndDisputesUsd: 0,
          revenuePerPayingOrganizationUsd: null,
          revenueUsd: 0,
        },
      },
    };
    return wrapInJsonApi(
      reports[kind] ?? reports.overview,
      `economics-${kind}-report`,
      `mock-economics-${kind}`,
    );
  }

  // The usage report is a plain object (not JSON:API): the models table reads
  // `rows`, so the generic empty collection would break its Usage columns.
  if (/\/admin\/model-pricing\/usage\/?$/.test(pathname)) {
    const usage: AdminModelUsageReport = { periodDays: 30, rows: [] };
    return usage;
  }

  // AdminModelPricingController serializes one report resource. An empty
  // collection deserializes to [] and ModelPricingToolbar's report.rows.filter
  // throws because an array has no rows.
  if (/\/admin\/model-pricing\/?$/.test(pathname)) {
    const report: Omit<AdminModelPricingReport, 'id'> = {
      isConversionPolicyConfigured: false,
      marginMultiplierGeneration: null,
      retrievedAt: new Date().toISOString(),
      rows: [],
      source: `${parsedUrl.origin}${pathname}`,
    };
    return wrapInJsonApi(report, 'model-pricing-report', 'model-pricing');
  }

  // AdminModelDetailController serializes one resource. The generic empty
  // collection deserializes to [] and the detail page reads model.offers.
  const modelDetailMatch = pathname.match(
    /\/admin\/model-details\/([^/]+)\/?$/,
  );
  if (modelDetailMatch) {
    const id = decodeURIComponent(modelDetailMatch[1] ?? '');
    const detail: Omit<AdminModelDetail, 'id'> = {
      candidates: [],
      category: 'image',
      description: null,
      isActive: true,
      key: 'mock-model',
      label: 'Mock Model',
      marginMultiplier: 1,
      offers: [],
      periodDays: 30,
      pinnedProvider: null,
      usage: [],
    };
    return wrapInJsonApi(detail, 'model-detail', id);
  }

  // WorkflowExecutionsController.findOne serializes one resource. The generic
  // empty collection deserializes to [] and the run page reads run.status.
  const executionMatch = pathname.match(/\/workflow-executions\/([^/]+)\/?$/);
  if (executionMatch) {
    const id = decodeURIComponent(executionMatch[1] ?? '');
    const now = new Date().toISOString();
    const execution: Omit<IWorkflowExecution, 'id'> = {
      completedAt: now,
      createdAt: now,
      inputValues: {},
      nodeResults: [],
      organizationId: 'mock-org-id-e2e-test',
      progress: 100,
      startedAt: now,
      status: WorkflowExecutionStatus.COMPLETED,
      trigger: WorkflowExecutionTrigger.MANUAL,
      updatedAt: now,
      userId: 'mock-user-id-e2e-test',
      workflow: { id: 'mock-workflow', label: 'Mock Workflow' },
      workflowId: 'mock-workflow',
    };
    return wrapInJsonApi(execution, 'workflow-execution', id);
  }

  // SocialSourcesController.getFeed returns its result raw, not JSON:API.
  if (/\/social-sources\/feed\/?$/.test(pathname)) {
    const feed: SocialSourcesResponse = {
      posts: [],
      sources: [],
      summary: { activeSources: 0, totalPosts: 0, totalSources: 0 },
    };
    return feed;
  }

  // AdsResearchController returns raw bodies, not JSON:API.
  if (/\/ads\/research\/?$/.test(pathname)) {
    const research: AdsResearchResponse = {
      connectedAds: [],
      filters: {},
      publicAds: [],
      summary: {
        connectedCount: 0,
        publicCount: 0,
        reviewPolicy: 'Review required.',
        selectedPlatform: 'all',
        selectedSource: 'all',
      },
    };
    return research;
  }

  if (/\/ads\/research\/industries\/?$/.test(pathname)) {
    const industries: string[] = [];
    return industries;
  }

  if (/\/research\/scans\/?$/.test(pathname)) {
    // A Pro organization with every scan left; `mockResearchScans` overrides.
    const scans: { data: ResearchScanStatus[] } = {
      data: (['trends', 'ads'] as const).map((library) => ({
        hasPlan: true,
        library,
        limit: { maxScans: 5, windowMs: 86_400_000 },
        nextAvailableAt: null,
        remaining: 5,
        used: 0,
      })),
    };
    return scans;
  }

  if (/\/ads\/research\/watchlist-readiness\/?$/.test(pathname)) {
    const readiness: AdWatchlistPlatformReadiness[] = [];
    return readiness;
  }

  if (/\/visual-projects\/catalog\/?$/.test(pathname)) {
    return wrapInJsonApi(
      {
        creditsPerSecond: null,
        defaultModelKey: null,
        defaultSettings: {
          durationFrames: 30,
          fps: 30,
          height: 360,
          width: 640,
        },
        isAvailable: true,
        limits: {
          allowedFps: [30],
          maxAssets: 12,
          maxDurationFrames: 30,
          maxDurationSeconds: 1,
          maxHeight: 360,
          maxOutputs: 8,
          maxPixels: 640 * 360,
          maxPromptBytes: 1024,
          maxPropsBytes: 1024,
          maxRepairs: 2,
          maxSourceBytes: 1024,
          maxWidth: 640,
          renderDeadlineSeconds: 120,
        },
        models: [],
        outputFormats: ['mp4'],
        rendererVersion: '0',
        unavailableReason: null,
      },
      'visual-code-catalog',
      'catalog',
    );
  }

  if (/\/visual-projects\/projects\/?$/.test(pathname)) {
    return { data: [], links: { cursor: { nextCursor: null } } };
  }

  return { data: [], meta: { totalCount: 0 } };
}

export async function registerProtectedAppHostFallbacks(
  page: Page,
): Promise<void> {
  await page.route(/\/v1\/organizations(?:\?|$|\/)/, handleOrganizationRoutes);
  await page.route(/\/v1\/auth\/bootstrap/, async (r) => {
    await r.fulfill({
      body: JSON.stringify(buildProtectedAppBootstrapPayload()),
      contentType: 'application/json',
      status: 200,
    });
  });
}

export async function setupApiMocks(
  page: Page,
  customMocks?: Record<string, (route: Route) => Promise<void>>,
): Promise<void> {
  // NOTE: Better Auth endpoint mocking is handled in auth.fixture.ts setupBetterAuthMocks()
  // which is registered AFTER this function so its handlers take priority.
  // Do NOT add Better Auth routes here or they will override the fixture's detailed mocks.

  // Playwright globs don't handle ports well, so derive the catch-all regex and
  // explicit resource URLs from the configured local API endpoint.
  const PROD_API = '**/api.genfeed.ai';
  const PROD_API_V1 = '**/api.genfeed.ai/v1';

  // Register broad fallbacks FIRST so later specific mocks win. Nightly E2E
  // builds bake NEXT_PUBLIC_API_ENDPOINT=https://api.genfeed.ai/v1 — the
  // production-host catch-all must sit below routeApi() or it shadows every
  // resource handler and pages deserialize the wrong JSON:API shape.
  const fallbackCollectionHandler = async (r: Route): Promise<void> => {
    const request = r.request();
    const { pathname } = new URL(request.url());
    // Unmocked preview tokens, visual project ids and turbo runs do not exist.
    // Their controllers return 404, rather than a successful collection document.
    if (
      request.method() === 'GET' &&
      (/\/public\/previews\/[^/]+\/?$/.test(pathname) ||
        /\/turbo-runs\/[^/]+\/?$/.test(pathname) ||
        /\/visual-projects\/(?!catalog\/?$|projects\/?$)[^/]+\/?$/.test(
          pathname,
        ))
    ) {
      await r.fulfill({
        body: JSON.stringify({
          errors: [
            { detail: 'Resource not found', status: '404', title: 'Not Found' },
          ],
        }),
        contentType: 'application/json',
        status: 404,
      });
      return;
    }

    await r.fulfill({
      body: JSON.stringify(buildUnhandledApiMockBody(r.request().url())),
      contentType: 'application/json',
      status: 200,
    });
  };

  await page.route(
    createPlaywrightApiRoutePattern(),
    fallbackCollectionHandler,
  );
  await page.route('**/api.genfeed.ai/v1/**', fallbackCollectionHandler);
  await page.route('**/api.genfeed.ai/**', fallbackCollectionHandler);

  const routeApi = async (
    pathPattern: string,
    handler: (route: Route) => Promise<void>,
  ): Promise<void> => {
    await page.route(`${PROD_API}${pathPattern}`, handler);
    await page.route(`${PROD_API_V1}${pathPattern}`, handler);
    await page.route(`${playwrightApiEndpoint}${pathPattern}`, handler);
  };

  await routeApi('/public/platform-flags**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(DEFAULT_PLATFORM_FLAGS),
    });
  });

  // The Approvals badge in the main menu reads a bare count on every page.
  await routeApi('/review-inbox/count**', async (route) => {
    await route.fulfill({ json: { waitingCount: 0 } });
  });

  // Agent-written Studio drafts are an LLM call (StudioProposalsResult, not a
  // JSON:API document). The default is the real shape with no drafts, so the
  // starter ideas show; specs that need drafts register their own handler.
  await routeApi('/brands/*/content/studio-proposals', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback();
      return;
    }
    const body = route.request().postDataJSON() as { surface?: string } | null;
    await route.fulfill({
      body: JSON.stringify({
        isBrandApproved: true,
        proposals: [],
        surface: body?.surface ?? 'image',
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // Users — register the generic handler first because Playwright matches
  // routes in reverse registration order. More specific /users/me/* mocks
  // must be registered after the catch-all so they take precedence.
  await routeApi('/users/**', async (r) => {
    await handleUserMeRoute(r);
  });

  await routeApi('/users/me/brands**', async (r) => {
    await handleUserMeBrandsRoute(r);
  });

  await routeApi('/users/me/organizations**', async (r) => {
    await handleUserMeOrganizationsRoute(r);
  });

  // #5502 the member has every native app installed, so the Apps launcher
  // shows what each app's organization and release access allows.
  await routeApi('/members/me/apps**', async (r) => {
    await r.fulfill({
      body: JSON.stringify({ installedAppIds: [...NATIVE_SECONDARY_APP_IDS] }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // The Library Overview and asset browser read raw summary counts (not
  // JSON:API); an empty library keeps every shelf at zero.
  await routeApi('/ingredients/summary**', async (r) => {
    const summary: ILibrarySummary = {
      byCategory: {},
      byShelf: {
        [LibraryShelf.APPROVED]: 0,
        [LibraryShelf.ARCHIVED]: 0,
        [LibraryShelf.FAILED]: 0,
        [LibraryShelf.GENERATING]: 0,
        [LibraryShelf.NEEDS_REVIEW]: 0,
        [LibraryShelf.REFERENCES]: 0,
        [LibraryShelf.REJECTED]: 0,
        [LibraryShelf.UNSORTED]: 0,
      },
      starredCount: 0,
      storageBytes: 0,
      total: 0,
      trashedCount: 0,
    };
    await r.fulfill({
      body: JSON.stringify(summary),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeApi('/brands**', async (r) => {
    await handleBrandsRoute(r);
  });

  await routeApi('/tasks**', async (r) => {
    await handleTasksRoute(r);
  });

  await routeApi('/templates**', async (r) => {
    await handleTemplatesRoute(r);
  });

  await routeApi('/newsletters/**', async (r) => {
    await handleNewslettersRoute(r);
  });

  // The warm-up targets endpoint returns a bare array (not a JSON:API
  // envelope). The generic fallback's `{ data: [], meta }` object would crash
  // RepliesWarmupTargets (`targets.map`), and a retained hidden route keeps
  // that error fallback in the DOM.
  await routeApi('/reply-bot-configs/warmup/targets**', async (r) => {
    if (r.request().method() !== 'GET') {
      await r.fallback();
      return;
    }
    await r.fulfill({
      body: JSON.stringify([]),
      contentType: 'application/json',
      status: 200,
    });
  });

  // Also a bare array: the person's own signed-in devices, this one included.
  // The fallback's object would crash the devices card on personal settings.
  await routeApi('/auth/devices', async (r) => {
    if (r.request().method() !== 'GET') {
      await r.fallback();
      return;
    }
    const devices: ISignedInDevice[] = [
      {
        browser: 'Chrome',
        id: 'mock-device-current',
        isCurrent: true,
        kind: 'browser',
        lastUsedAt: '2026-12-01T10:00:00.000Z',
        os: 'macOS',
        signedInAt: '2026-12-01T10:00:00.000Z',
      },
    ];
    await r.fulfill({ json: devices });
  });

  await routeApi('/onboarding/**', async (r) => {
    await handleOnboardingRoute(r);
  });

  await routeApi('/trends**', async (r) => {
    await handleTrendsRoute(r);
  });

  // DashboardLayoutsService.findForPage checks `response.data.data === null`
  // to mean "no saved layout, render the default page" — the generic
  // fallback below returns `data: []` (an array) for this GET, which is
  // truthy and not `null`, so callers treat it as a real (garbage) layout and
  // WorkspaceOverviewContent's DashboardOpenUIRenderer shows "Unsupported
  // dashboard output" instead of the default operational-home content.
  await routeApi('/dashboard-layouts**', async (r) => {
    if (r.request().method() !== 'GET') {
      await r.fallback();
      return;
    }
    await r.fulfill({
      body: JSON.stringify({ data: null }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // Studio's composer draft is one resource per user and brand. No saved
  // draft is `data: null` (the collection fallback's `[]` is not a draft);
  // a save answers with the stored payload.
  await routeApi('/studio-generate-drafts/**', async (r) => {
    if (r.request().method() === 'GET') {
      await r.fulfill({
        body: JSON.stringify({ data: null }),
        contentType: 'application/json',
        status: 200,
      });
      return;
    }
    await r.fulfill({
      body: JSON.stringify(
        wrapInJsonApi(
          { ...(r.request().postDataJSON() ?? {}), droppedReferenceIds: [] },
          'studio-generate-draft',
          'mock-studio-generate-draft',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    });
  });

  await page.route('**/api/creative-patterns**', async (r) => {
    await r.fulfill({
      body: JSON.stringify({
        data: [],
        meta: { page: 1, pageSize: 0, totalCount: 0 },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  await page.route('**/services/*/verify**', async (r) => {
    await r.fulfill({
      body: JSON.stringify({ success: true }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // Agent panel chrome requests made from the protected layout.
  await routeApi('/threads**', async (r) => {
    await r.fulfill({
      body: JSON.stringify(
        wrapCollectionInJsonApi([], 'threads', 'mock-thread'),
      ),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeApi('/runs/active**', async (r) => {
    await r.fulfill({
      body: JSON.stringify(wrapCollectionInJsonApi([], 'runs', 'mock-run')),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeApi('/credentials/mentions**', async (r) => {
    await r.fulfill({
      body: JSON.stringify({ mentions: [] }),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeApi('/credentials/brand/**/account-health**', async (r) => {
    await r.fulfill({
      body: JSON.stringify([]),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeApi('/credentials/brand/**/publishing-readiness**', async (r) => {
    await r.fulfill({
      body: JSON.stringify([]),
      contentType: 'application/json',
      status: 200,
    });
  });

  // How one video measures up to one account's limits (#13626). The
  // collection fallback has no `diagnostics`; by default the video complies.
  await routeApi('/credentials/*/video-conversion/*', async (r) => {
    const status: ChannelVideoStatus = {
      assetId: new URL(r.request().url()).pathname.split('/').at(-1) ?? '',
      conversion: null,
      diagnostics: [],
      isAvailable: true,
      isConvertible: false,
    };
    await r.fulfill({ json: status });
  });

  await routeApi('/agent/credits**', async (r) => {
    await r.fulfill({
      body: JSON.stringify({ balance: 500, modelCosts: {} }),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeApi('/auth/bootstrap**', async (r) => {
    await r.fulfill({
      body: JSON.stringify(buildProtectedAppBootstrapPayload()),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeApi('/brands/*/activities**', async (r) => {
    await r.fulfill({
      body: JSON.stringify(
        wrapCollectionInJsonApi([], 'activities', 'mock-brand-activity'),
      ),
      contentType: 'application/json',
      status: 200,
    });
  });

  // Core resource routes (prod api.genfeed.ai + local dev)
  await routeApi('/elements**', async (r) => {
    if (!isCollectionResourceRequest(r.request().url(), 'elements')) {
      await r.fallback();
      return;
    }
    await r.fulfill({
      body: JSON.stringify(buildEmptyElementsAggregatePayload()),
      contentType: 'application/json',
      status: 200,
    });
  });

  // Element collection routes are not the /elements aggregate document.
  await routeApi('/elements/scenes**', async (r) => {
    if (
      r.request().method() !== 'GET' ||
      !isCollectionResourceRequest(r.request().url(), 'scenes')
    ) {
      await r.fallback();
      return;
    }
    await r.fulfill({
      body: JSON.stringify(
        wrapCollectionInJsonApi([], 'element-scene', 'scene'),
      ),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeApi('/videos/**', handleVideoRoutes);

  await routeApi('/images/**', handleImageRoutes);

  // Collection-root `GET /musics?...` does not match `/musics/**`.
  await routeApi('/musics**', handleMusicRoutes);

  await routeApi('/avatars/**', handleAvatarRoutes);

  // The voices page and the voice studio read the connected ElevenLabs
  // account. The collection fallback has no `connection`, so answer with
  // the documented page shape: no account connected.
  await routeApi('/voices/elevenlabs/account**', async (r) => {
    await r.fulfill({
      body: JSON.stringify({
        data: {
          connection: { status: 'disconnected' },
          hasMore: false,
          nextPageToken: null,
          voices: [],
        },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeApi('/prompts/**', handlePromptRoutes);

  await routeApi('/trainings/**', handleTrainingRoutes);

  await routeApi('/folders**', async (r) => {
    await r.fulfill({
      body: JSON.stringify(wrapCollectionInJsonApi([], 'folders', 'folder')),
      contentType: 'application/json',
      status: 200,
    });
  });

  // Collection roots (`/organizations?mine=true`, `/credits`) do not match
  // `/resource/**`. Use `/resource**` so the query-string and bare-list
  // requests hit the same handlers as nested paths.
  await routeApi('/organizations**', handleOrganizationRoutes);

  await routeApi('/billing**', handleBillingRoutes);

  await routeApi('/subscriptions**', handleBillingRoutes);

  await routeApi('/referrals/me**', async (r) => {
    if (r.request().method() !== 'GET') {
      await r.fallback();
      return;
    }
    await r.fulfill({
      body: JSON.stringify(buildReferralProgramMockBody()),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeApi('/credits**', handleBillingRoutes);

  await routeApi('/payments**', handleBillingRoutes);

  await routeApi('/analytics/**', handleAnalyticsRoutes);

  await routeApi('/activities/**', handleAnalyticsRoutes);

  await routeApi('/settings/**', handleSettingsRoutes);

  await routeApi('/system/db-mode**', async (r) => {
    await r.fulfill({
      body: JSON.stringify({ mode: 'development' }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // Glob `**` is path-segment based and can miss `?mine=true` / bootstrap
  // query URLs. Register regex last so they beat both the glob mocks and the
  // network-guard `**/*` abort of api.genfeed.ai.
  await registerProtectedAppHostFallbacks(page);

  await page.route(/api\.genfeed\.ai\/v1\/health(?:\?.*)?$/, async (r) => {
    await r.fulfill({
      body: JSON.stringify({ status: 'ok' }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // Catch-all for unmocked local dev API calls (health checks, etc.)
  // Only matches /v1/health and unknown endpoints — specific routes above take priority.
  // NOTE: Playwright evaluates routes in reverse registration order, so this catch-all
  // must be registered FIRST (before specific routes) to have lowest priority.
  // Since it's registered last here, we restrict it to non-resource paths only.
  await page.route(/local\.genfeed\.ai:3010\/v1\/health/, async (r) => {
    await r.fulfill({
      body: JSON.stringify({ status: 'ok' }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // External services — CRITICAL: never call real APIs
  await page.route('**/api.stripe.com/**', async (r) => {
    await r.fulfill({
      body: JSON.stringify({ mock: true, success: true }),
      contentType: 'application/json',
      status: 200,
    });
  });
  await page.route('**/api.elevenlabs.io/**', async (r) => {
    await r.fulfill({
      body: JSON.stringify({ mock: true, success: true }),
      contentType: 'application/json',
      status: 200,
    });
  });
  await page.route('**/api.heygen.com/**', async (r) => {
    await r.fulfill({
      body: JSON.stringify({ mock: true, success: true }),
      contentType: 'application/json',
      status: 200,
    });
  });
  await page.route('**/api.argil.ai/**', async (r) => {
    await r.fulfill({
      body: JSON.stringify({ mock: true, success: true }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // Apply custom mocks if provided
  if (customMocks) {
    for (const [pattern, handler] of Object.entries(customMocks)) {
      await page.route(pattern, handler);
    }
  }
}

/**
 * Sets up mock for a specific API endpoint
 *
 * @param page - Playwright Page instance
 * @param urlPattern - URL pattern to match (glob syntax)
 * @param response - Response body to return
 * @param options - Additional response options
 */
export async function mockApiEndpoint(
  page: Page,
  urlPattern: string,
  response: unknown,
  options: {
    status?: number;
    contentType?: string;
    delay?: number;
  } = {},
): Promise<void> {
  const { status = 200, contentType = 'application/json', delay = 0 } = options;

  await page.route(urlPattern, async (route) => {
    if (delay > 0) {
      await waitRealTime(delay);
    }

    await route.fulfill({
      body: typeof response === 'string' ? response : JSON.stringify(response),
      contentType,
      status,
    });
  });
}

/**
 * Mocks an API endpoint to return an error
 *
 * @param page - Playwright Page instance
 * @param urlPattern - URL pattern to match
 * @param errorCode - HTTP status code
 * @param errorMessage - Error message
 */
export async function mockApiError(
  page: Page,
  urlPattern: string,
  errorCode: number,
  errorMessage: string,
): Promise<void> {
  await page.route(urlPattern, async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        errors: [
          {
            detail: errorMessage,
            status: errorCode.toString(),
            title: errorMessage,
          },
        ],
      }),
      contentType: 'application/json',
      status: errorCode,
    });
  });
}

/**
 * Mocks WebSocket connections (for real-time updates)
 *
 * Note: Playwright has limited WebSocket support, this provides basic mocking
 */
export async function mockWebSocket(page: Page): Promise<void> {
  // Intercept WebSocket upgrade requests
  await page.route('**/notifications.genfeed.ai/**', async (route) => {
    // For HTTP requests to the WebSocket endpoint
    await route.fulfill({
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
      },
      status: 101,
    });
  });
}
