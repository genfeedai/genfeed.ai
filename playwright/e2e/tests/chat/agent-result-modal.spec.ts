import { readFileSync } from 'node:fs';
import path from 'node:path';
import { brandPath } from '@e2e/utils/app-chrome';
import {
  IngredientCategory,
  PostStatus,
  ReviewRejectionReason,
  TurboRunItemStatus,
  TurboRunStatus,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import {
  generateMockPost,
  mockActiveSubscription,
  mockNodeTypes,
  mockPostDetail,
  mockWorkflowCrud,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { testNodeTypes, testWorkflows } from '../../fixtures/test-data.fixture';
import { mockAgentSocketHandshake } from '../../utils/agent-socket';
import { buildAnalyticsPeriodOverview } from '../../utils/api-interceptor';

const THREAD_ID = 'thread-result-details';
const VIDEO_ID = 'agent-result-video-e2e';
const VIDEO_URL = `https://cdn.genfeed.ai/mock/${VIDEO_ID}.mp4`;
/** The first visit compiles the route, which outlasts the default on CI. */
const ROUTE_TIMEOUT_MS = 180_000;
const CREATED_AT = '2026-12-06T10:00:00.000Z';
const VIDEO_FIXTURE = path.join(
  process.cwd(),
  'playwright/e2e/fixtures/media/studio-clip.mp4',
);

const VIDEO_CARD = {
  assetId: VIDEO_ID,
  assetKind: 'video',
  id: 'result-1',
  title: 'Vertical reel',
  type: 'content_preview_card',
  videos: [VIDEO_URL],
};
const MUSIC_ID = 'agent-result-music-e2e';
const MUSIC_URL = `https://cdn.genfeed.ai/mock/${MUSIC_ID}.mp3`;
const MUSIC_CARD = {
  assetId: MUSIC_ID,
  assetKind: 'music',
  audio: [MUSIC_URL],
  id: `music-gen-${MUSIC_ID}`,
  title: 'Music generated',
  type: 'content_preview_card',
};
const POST_ID = 'agent-result-post-e2e';
const POST_CARD = {
  contentFormat: 'social_post',
  id: `saved-post-${POST_ID}`,
  textContent: 'Doors open at nine.',
  title: 'Launch post',
  type: 'content_preview_card',
};
const ANALYTICS_CARD = {
  data: { period: '30d' },
  id: 'analytics-snapshot:mock-org-id-e2e-test:30d',
  metrics: { items: [{ label: 'Views', value: 4200 }] },
  title: 'Analytics summary (30d)',
  type: 'analytics_snapshot_card',
};
const TRENDS_CARD = {
  id: 'trends-tiktok-1766150000000',
  outcomeBullets: ['Cozy gaming'],
  primaryCta: { href: '/discovery/trends?source=trends', label: 'Open trends' },
  status: 'completed',
  title: 'TikTok trends loaded',
  type: 'completion_summary_card',
};
const WORKFLOW = testWorkflows[0];
const WORKFLOW_CARD = {
  ctas: [
    {
      href: brandPath(`${APP_ROUTES.AUTOMATION.WORKFLOWS}/${WORKFLOW.id}`),
      label: 'Open workflow',
    },
    { href: brandPath(APP_ROUTES.AUTOMATION.RUNS), label: 'Open executions' },
  ],
  id: 'workflow-created-1',
  title: 'Automation created',
  type: 'workflow_created_card',
  workflowId: WORKFLOW.id,
  workflowName: WORKFLOW.name,
};
const RUN_ID = 'agent-result-run-e2e';
const RUN_CARD = {
  completedCount: 2,
  data: { turboRunId: RUN_ID },
  id: 'turbo-run-1',
  platforms: ['twitter', 'linkedin'],
  title: 'Turbo run complete',
  type: 'turbo_run_result_card',
};
const TREND = {
  createdAt: CREATED_AT,
  expiresAt: '2026-12-31T10:00:00.000Z',
  growthRate: 12,
  id: 'trend-1',
  isCurrent: true,
  mentions: 5400,
  metadata: { growthMeasured: true },
  platform: 'tiktok',
  requiresAuth: false,
  topic: 'Cozy gaming',
  viralityScore: 72,
};

/** An organization with one measured brand. */
async function mockOrganizationAnalytics(page: Page): Promise<void> {
  const totals = { totalEngagement: 310, totalPosts: 12, totalViews: 4200 };
  await page.route(/\/organizations\/[^/]+\/analytics(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        data: {
          attributes: { ...totals, totalBrands: 1, totalUsers: 2 },
          id: 'organization-analytics',
          type: 'analytics',
        },
      },
    }),
  );
  await page.route(
    /\/organizations\/[^/]+\/analytics\/platforms(?:\?|$)/,
    (route) =>
      route.fulfill({
        json: {
          data: [
            {
              attributes: { platform: 'tiktok', postCount: 12, views: 4200 },
              id: 'tiktok',
              type: 'platform-comparison',
            },
          ],
        },
      }),
  );
  await page.route(/\/analytics\/overview(?:\?|$)/, (route) =>
    route.fulfill({
      json: buildAnalyticsPeriodOverview({
        ...totals,
        coveredDestinations: 12,
        eligibleDestinations: 12,
        publishedDestinations: 12,
        viewDestinations: 12,
      }),
    }),
  );
  await page.route(/\/analytics\/brands(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        data: {
          attributes: {
            data: [
              {
                ...totals,
                activePlatforms: ['tiktok'],
                avgEngagementRate: 7.4,
                growth: 3,
                id: 'brand-1',
                name: 'Moonrise Studio',
                organizationId: 'mock-org-id-e2e-test',
                organizationName: 'Test Organization',
              },
            ],
            pagination: { limit: 64, page: 1, total: 1, totalPages: 1 },
            totals: { ...totals, growth: 3 },
          },
          id: 'brand-stats',
          type: 'analytics-brand-stats',
        },
      },
    }),
  );
}

/** A thread whose reply holds one result card. */
async function mockConversation(
  page: Page,
  card: object,
  content = 'Your result is ready.',
): Promise<void> {
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockAgentSocketHandshake(page);
  await page.route(VIDEO_URL, (route) =>
    route.fulfill({
      body: readFileSync(VIDEO_FIXTURE),
      contentType: 'video/mp4',
    }),
  );
  await page.route('**/runs/active', (route) =>
    route.fulfill({ json: { data: [] } }),
  );
  await page.route(/\/threads(?:\?.*)?$/, (route) =>
    route.fulfill({ json: { data: [], meta: { totalCount: 0 } } }),
  );
  await page.route(`**/threads/${THREAD_ID}`, (route) =>
    route.fulfill({
      json: {
        data: {
          attributes: {
            brandId: 'brand-1',
            contextVersion: 1,
            createdAt: CREATED_AT,
            id: THREAD_ID,
            status: 'active',
            title: 'Vertical reel',
            updatedAt: CREATED_AT,
          },
          id: THREAD_ID,
          type: 'threads',
        },
      },
    }),
  );
  await page.route(`**/threads/${THREAD_ID}/messages**`, (route) =>
    route.fulfill({
      json: {
        data: [
          {
            attributes: {
              content,
              createdAt: CREATED_AT,
              metadata: {
                uiActions: [card],
              },
              role: 'assistant',
              threadId: THREAD_ID,
            },
            id: 'message-1',
            type: 'thread-message',
          },
        ],
        meta: { totalCount: 1 },
      },
    }),
  );
  await page.route(`**/threads/${THREAD_ID}/snapshot`, (route) =>
    route.fulfill({
      json: {
        activeRun: null,
        lastAssistantMessage: null,
        lastSequence: 0,
        latestProposedPlan: null,
        latestUiBlocks: null,
        memorySummaryRefs: [],
        pendingApprovals: [],
        pendingInputRequests: [],
        profileSnapshot: null,
        sessionBinding: null,
        source: 'agent',
        threadId: THREAD_ID,
        threadStatus: 'active',
        timeline: [],
        title: 'Vertical reel',
      },
    }),
  );
  await page.route('**/v1/ingredients**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/review-requests')) {
      await route.fulfill({ json: { data: [] } });
      return;
    }
    if (
      route.request().method() !== 'GET' ||
      /\/(summary|posts|children)$/.test(pathname)
    ) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      json: {
        data: [
          {
            attributes: {
              brandId: 'brand-1',
              category: IngredientCategory.VIDEO,
              cdnUrl: VIDEO_URL,
              createdAt: CREATED_AT,
              height: 1920,
              metadata: { label: 'Vertical reel', model: 'kling-v4.0' },
              organizationId: 'mock-org-id-e2e-test',
              scope: 'USER',
              status: 'GENERATED',
              width: 1080,
            },
            id: VIDEO_ID,
            type: 'ingredients',
          },
        ],
        meta: { page: 1, pageSize: 100, totalCount: 1 },
      },
    });
  });
}

/** Two finished drafts; a decision on one is kept, as the API keeps it. */
async function mockDraftRun(page: Page): Promise<Record<string, unknown>[]> {
  const decisions: Record<string, unknown>[] = [];
  let items: Record<string, unknown>[] = [
    {
      caption: 'We stopped writing posts from scratch in March.',
      id: 'draft-1',
      platform: 'twitter',
    },
    {
      caption: 'Three signs a caption was written for nobody.',
      id: 'draft-2',
      platform: 'linkedin',
    },
  ].map((item) => ({
    ...item,
    createdAt: CREATED_AT,
    format: 'post',
    scheduledDate: '2026-12-29T09:00:00.000Z',
    status: TurboRunItemStatus.COMPLETED,
  }));

  await page.route(
    new RegExp(`/turbo-runs/${RUN_ID}(/items/action)?$`),
    async (route) => {
      const request = route.request();
      if (request.method() === 'POST') {
        const { action, itemIds, rejectionReason } = request.postDataJSON() as {
          action: string;
          itemIds: string[];
          rejectionReason?: ReviewRejectionReason;
        };
        decisions.push({ action, itemIds, rejectionReason });
        items = items.map((item) =>
          itemIds.includes(String(item.id))
            ? {
                ...item,
                rejectionReason,
                reviewDecision: action === 'approve' ? 'approved' : 'rejected',
              }
            : item,
        );
      }
      await route.fulfill({
        json: {
          data: {
            attributes: {
              brandId: 'brand-1',
              completedCount: 2,
              createdAt: CREATED_AT,
              failedCount: 0,
              items,
              platforms: RUN_CARD.platforms,
              status: TurboRunStatus.COMPLETED,
              totalCount: 2,
            },
            id: RUN_ID,
            type: 'turbo-run',
          },
        },
      });
    },
  );
  return decisions;
}

test.describe('Agent result details', () => {
  test('approves one draft and refuses the other without leaving the thread', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await page.setViewportSize({ height: 1100, width: 1440 });
    await mockConversation(page, RUN_CARD, 'Your posts are ready.');
    const decisions = await mockDraftRun(page);
    await page.goto(brandPath(`${APP_ROUTES.AGENT.ROOT}/${THREAD_ID}`), {
      timeout: ROUTE_TIMEOUT_MS,
      waitUntil: 'domcontentloaded',
    });

    const drafts = page.getByTestId('turbo-run-result-preview');
    await expect(drafts).toHaveCount(2);
    const [first, second] = [drafts.nth(0), drafts.nth(1)];
    const approve = { name: /^Approve this/ };
    await expect(first.getByRole('button', approve)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('thread-drafts.png') });

    await first.getByRole('button', approve).click();
    await expect(first.getByRole('status')).toHaveText('Approved');

    await second.getByRole('button', { name: /^Refuse this/ }).click();
    await page.screenshot({ path: testInfo.outputPath('thread-why.png') });
    await second.getByRole('button', { name: 'Not my voice' }).click();
    // The refused draft stays in the conversation, with its reason.
    await expect(second.getByRole('status')).toHaveText(
      'Refused: Not my voice',
    );
    await expect(
      second.getByText('Three signs a caption was written for nobody.'),
    ).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('thread-decided.png') });

    expect(decisions).toEqual([
      { action: 'approve', itemIds: ['draft-1'], rejectionReason: undefined },
      {
        action: 'reject',
        itemIds: ['draft-2'],
        rejectionReason: ReviewRejectionReason.OFF_VOICE,
      },
    ]);
  });

  for (const viewport of [
    { height: 900, width: 1440 },
    { height: 844, width: 390 },
  ]) {
    test(`opens over the conversation at ${viewport.width}`, async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await mockConversation(page, VIDEO_CARD);
      await page.goto(brandPath(`${APP_ROUTES.AGENT.ROOT}/${THREAD_ID}`), {
        timeout: ROUTE_TIMEOUT_MS,
        waitUntil: 'domcontentloaded',
      });

      const reply = page.getByText('Your result is ready.');
      await expect(reply).toBeVisible();
      await page.getByRole('button', { name: 'Details' }).click();

      const dialog = page.getByRole('dialog', { name: 'Vertical reel' });
      await expect(dialog.getByLabel('Video player')).toBeVisible();
      await testInfo.attach('details', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      // Header and footer stay on screen while the details scroll.
      const done = dialog.getByRole('button', { exact: true, name: 'Done' });
      await expect(done).toBeInViewport({ ratio: 1 });
      await expect(
        dialog.getByRole('button', { exact: true, name: 'Close' }),
      ).toBeInViewport({ ratio: 1 });
      await expect(
        dialog.getByRole('link', { name: 'Open in Library' }),
      ).toHaveAttribute('href', new RegExp(`/library/.*asset=${VIDEO_ID}`));
      const overflow = await dialog.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      // Reload keeps it open; closing leaves the conversation.
      await page.reload({
        timeout: ROUTE_TIMEOUT_MS,
        waitUntil: 'domcontentloaded',
      });
      await expect(dialog.getByLabel('Video player')).toBeVisible();
      await done.click();
      await expect(dialog).toBeHidden();
      await expect(page).not.toHaveURL(/result=/);
      await expect(reply).toBeVisible();

      // Back closes it too.
      await page.getByRole('button', { name: 'Details' }).click();
      await expect(dialog).toBeVisible();
      await page.goBack();
      await expect(dialog).toBeHidden();
      await expect(reply).toBeVisible();
    });

    test(`opens music over the conversation at ${viewport.width}`, async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await mockConversation(page, MUSIC_CARD);
      await page.route(/\/v1\/ingredients(?:\/batch)?(?:\?|$)/, (route) =>
        route.fulfill({
          json: {
            data: [
              {
                attributes: {
                  brandId: 'brand-1',
                  category: IngredientCategory.MUSIC,
                  cdnUrl: MUSIC_URL,
                  createdAt: CREATED_AT,
                  metadata: { label: 'Bright synthwave' },
                  organizationId: 'mock-org-id-e2e-test',
                  scope: 'USER',
                  status: 'GENERATED',
                },
                id: MUSIC_ID,
                type: 'ingredients',
              },
            ],
            meta: { page: 1, pageSize: 100, totalCount: 1 },
          },
        }),
      );
      await page.goto(brandPath(`${APP_ROUTES.AGENT.ROOT}/${THREAD_ID}`), {
        timeout: ROUTE_TIMEOUT_MS,
        waitUntil: 'domcontentloaded',
      });
      await page.getByRole('button', { name: 'Details' }).click();

      const dialog = page.getByRole('dialog', { name: 'Bright synthwave' });
      await expect(
        dialog.getByRole('link', { name: 'Open in Library' }),
      ).toHaveAttribute('href', new RegExp(`/library/.*asset=${MUSIC_ID}`));
      await expect(
        dialog.getByRole('button', { name: /^play/i }),
      ).toBeVisible();
      await testInfo.attach('music-details', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      const overflow = await dialog.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test(`opens a post over the conversation at ${viewport.width}`, async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await mockConversation(page, POST_CARD);
      await mockPostDetail(
        page,
        generateMockPost({
          description: '<p>Doors open at nine.</p>',
          id: POST_ID,
          label: 'Launch post',
          status: PostStatus.DRAFT,
        }),
      );
      await page.goto(brandPath(`${APP_ROUTES.AGENT.ROOT}/${THREAD_ID}`), {
        timeout: ROUTE_TIMEOUT_MS,
        waitUntil: 'domcontentloaded',
      });
      await page.getByRole('button', { name: 'Details' }).click();

      const dialog = page.getByRole('dialog', { name: 'Launch post' });
      await expect(
        dialog.getByText('Doors open at nine.').first(),
      ).toBeVisible();
      await testInfo.attach('post-details', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await expect(
        dialog.getByRole('link', { exact: true, name: 'Open post' }),
      ).toHaveAttribute('href', new RegExp(`/publishing/posts/${POST_ID}$`));
      const overflow = await dialog.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      const done = dialog.getByRole('button', { exact: true, name: 'Done' });
      await expect(done).toBeInViewport({ ratio: 1 });
      await done.click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText('Your result is ready.')).toBeVisible();
    });

    test(`opens analytics over the conversation at ${viewport.width}`, async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await mockConversation(page, ANALYTICS_CARD);
      await mockOrganizationAnalytics(page);
      await page.goto(brandPath(`${APP_ROUTES.AGENT.ROOT}/${THREAD_ID}`), {
        timeout: ROUTE_TIMEOUT_MS,
        waitUntil: 'domcontentloaded',
      });
      await page.getByRole('button', { name: 'Details' }).click();

      const dialog = page.getByRole('dialog', {
        name: 'Analytics, last 30 days',
      });
      await expect(
        dialog.getByRole('region', { name: 'Organization metrics' }),
      ).toContainText('4.2K');
      await expect(
        dialog.getByRole('link', { name: 'Open Moonrise Studio analytics' }),
      ).toBeAttached();
      await testInfo.attach('analytics-details', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await expect(
        dialog.getByRole('link', { exact: true, name: 'Open analytics' }),
      ).toHaveAttribute(
        'href',
        /\/analytics\/overview\?startDate=[\d-]+&endDate=[\d-]+$/,
      );
      const overflow = await dialog.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      const done = dialog.getByRole('button', { exact: true, name: 'Done' });
      await expect(done).toBeInViewport({ ratio: 1 });
      await done.click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText('Your result is ready.')).toBeVisible();
    });

    test(`opens trends over the conversation at ${viewport.width}`, async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await mockConversation(page, TRENDS_CARD);
      await page.route('**/trends/discovery**', (route) =>
        route.fulfill({
          json: {
            summary: {
              connectedPlatforms: ['tiktok'],
              lockedPlatforms: [],
              totalTrends: 1,
            },
            trends: [TREND],
          },
        }),
      );
      await page.goto(brandPath(`${APP_ROUTES.AGENT.ROOT}/${THREAD_ID}`), {
        timeout: ROUTE_TIMEOUT_MS,
        waitUntil: 'domcontentloaded',
      });
      await expect(page.getByText('Cozy gaming')).toBeVisible();
      await testInfo.attach('trends-card', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.getByRole('button', { name: 'See all' }).click();

      const dialog = page.getByRole('dialog', { exact: true, name: 'Trends' });
      await expect(
        dialog.getByRole('link', { name: 'Open Cozy gaming' }),
      ).toHaveAttribute('href', /\/discovery\/trends\/trend-1$/);
      await testInfo.attach('trends-details', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await expect(
        dialog.getByRole('link', { exact: true, name: 'Open trends' }),
      ).toHaveAttribute('href', /\/discovery\/trends\?source=trends$/);
      const overflow = await dialog.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      const done = dialog.getByRole('button', { exact: true, name: 'Done' });
      await expect(done).toBeInViewport({ ratio: 1 });
      await done.click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText('Your result is ready.')).toBeVisible();
    });

    test(`opens a workflow over the conversation at ${viewport.width}`, async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      // Long enough to scroll, so a jump on opening or closing would show.
      await mockConversation(
        page,
        WORKFLOW_CARD,
        [
          ...Array.from({ length: 40 }, (_, i) => `Step ${i + 1} is done.`),
          'Your result is ready.',
        ].join('\n\n'),
      );
      await mockWorkflowCrud(page, testWorkflows);
      await mockNodeTypes(page, testNodeTypes);
      const conversationPath = brandPath(
        `${APP_ROUTES.AGENT.ROOT}/${THREAD_ID}`,
      );
      await page.goto(conversationPath, {
        timeout: ROUTE_TIMEOUT_MS,
        waitUntil: 'domcontentloaded',
      });
      const openWorkflow = page.getByRole('link', { name: 'Open workflow' });
      await openWorkflow.click();

      const canvas = page.getByTestId('workflow-canvas-modal');
      // The editor asks for a wider screen on a phone, as its own page does.
      await expect(
        viewport.width < 1024
          ? canvas.getByText('Desktop Required')
          : canvas.getByRole('heading', { name: WORKFLOW.name }),
      ).toBeVisible();
      expect(new URL(page.url()).pathname).toBe(conversationPath);
      await testInfo.attach('workflow-canvas', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await canvas.getByRole('button', { name: 'Close' }).click();
      await expect(canvas).toBeHidden();
      await expect(openWorkflow).toBeInViewport();
      await expect(page.getByText('Step 1 is done.')).not.toBeInViewport();
    });
  }
});
