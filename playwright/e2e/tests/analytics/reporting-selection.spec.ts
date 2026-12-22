import { PostStatus } from '@genfeedai/contracts';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import {
  generateMockPost,
  mockActiveSubscription,
  mockAnalyticsData,
  mockPostDetail,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

const credentialId = 'caccount000000000000000001';
const postId = 'cpost00000000000000000001';
const startDate = '2026-01-02';
const endDate = '2026-01-04';

test.use({ navigateOnSetup: false });
test('authenticated reporting selection survives post detail and a focused return outside the top fifty', async ({
  authenticatedPage: page,
}, testInfo) => {
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockAnalyticsData(page);
  await mockPostDetail(
    page,
    generateMockPost({
      id: postId,
      label: 'Selected destination',
      platform: 'twitter',
      status: PostStatus.PUBLIC,
      targetExecutionState: 'published',
      publishedAt: '2026-01-02T12:00:00.000Z',
      publicationDate: '2026-01-02T12:00:00.000Z',
      credential: {
        id: credentialId,
        platform: 'twitter',
        label: 'Account one',
      },
      brand: 'brand-1',
    }),
  );
  const reportingReads: Array<{ path: string; query: Record<string, string> }> =
    [];
  let visitedPost = false;
  const destination = {
    postId,
    contentPostId: postId,
    credentialId,
    label: 'Selected destination',
    platform: 'twitter',
    brandName: 'Brand 1',
    totalViews: 20,
    totalLikes: 2,
    totalComments: 0,
    totalShares: 0,
    totalSaves: 0,
    totalEngagement: 2,
    engagementRate: 10,
    measurementBasis: 'period-gain',
    metricsStatus: 'collected',
    measuredAt: '2026-01-04',
  };
  await page.route(
    createPlaywrightMockApiRoutePattern(
      'analytics/(top|overview|accounts)(?:\\?.*)?$',
    ),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      expect(request.method()).toBe('GET');
      expect(request.headers().authorization).toMatch(/^Bearer /);
      reportingReads.push({
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
      });
      let attributes: unknown;
      if (url.pathname.endsWith('/accounts')) {
        attributes = {
          accounts: [
            {
              identity: {
                credentialId,
                label: 'Account one',
                platform: 'twitter',
                brandId: 'brand-1',
                brandLabel: 'Brand 1',
                isConnected: true,
              },
              metrics: [],
              publishedPosts: 1,
            },
          ],
          page: 1,
          limit: 100,
          total: 1,
          totalPages: 1,
          unattributedPostCount: 0,
        };
      } else if (url.pathname.endsWith('/overview')) {
        attributes = {
          totalPosts: 1,
          totalViews: 20,
          totalEngagement: 2,
          totalImpressions: 200,
          coveredDestinations: 1,
          viewDestinations: 1,
          eligibleDestinations: 1,
          publishedDestinations: 1,
          measurementTimezone: 'UTC',
          avgEngagementRate: 10,
          growth: { views: 0, posts: 0, engagement: 0 },
        };
      } else {
        const focused = url.searchParams.get('postId');
        const rows =
          focused === postId || !visitedPost
            ? [destination]
            : Array.from({ length: 50 }, (_, i) => ({
                ...destination,
                postId: `cranked0000000000000000${i}`,
                label: `New ranking ${i}`,
                totalViews: 1000 + i,
              }));
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            data: rows.map((row) => ({
              id: `${row.postId}:${row.credentialId}`,
              type: 'analytics-top-post',
              attributes: row,
            })),
          }),
        });
        return;
      }
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          data: { id: 'report', type: 'analytics', attributes },
        }),
      });
    },
  );
  await page.goto(
    brandPath(`/analytics/overview?startDate=${startDate}&endDate=${endDate}`),
    { waitUntil: 'domcontentloaded', timeout: 240000 },
  );
  const filters = page.getByRole('group', { name: 'Reporting filters' });
  await expect(filters).toBeVisible({ timeout: 180000 });
  await filters.getByRole('button', { name: /Filter/ }).click();
  await page.getByRole('menuitem', { name: /^Network/ }).hover();
  await page
    .getByRole('menuitemradio', { name: 'twitter', exact: true })
    .click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/platform=twitter/);
  await filters.getByRole('button', { name: /Filter/ }).click();
  await page.getByRole('menuitem', { name: /^Account/ }).hover();
  await page
    .getByRole('menuitemradio', { name: 'Account one · twitter', exact: true })
    .click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(`credentialId=${credentialId}`));
  await expect(
    filters.getByRole('link', { name: 'Account details and evaluation' }),
  ).toHaveAttribute(
    'href',
    new RegExp(
      `analytics/accounts/${credentialId}.*platform=twitter.*credentialId=${credentialId}`,
    ),
  );
  await expect(page.locator('a[href$="/analytics/accounts"]')).toHaveCount(0);
  const postLink = page
    .getByRole('link', { name: /Selected destination/ })
    .first();
  await expect(postLink).toHaveAttribute(
    'href',
    brandPath(
      `/publishing/posts/${postId}?startDate=${startDate}&endDate=${endDate}&platform=twitter&credentialId=${credentialId}`,
    ),
  );
  await postLink.click();
  await expect(page).toHaveURL(new RegExp(`/publishing/posts/${postId}`), {
    timeout: 180000,
  });
  // A prefetched post request is not a visit. Change the ranking only
  // once the browser actually reaches the selected post.
  visitedPost = true;
  const performance = page.getByRole('region', {
    name: 'Performance',
    exact: true,
  });
  await expect(performance).toContainText(`twitter · ${credentialId}`, {
    timeout: 180000,
  });
  await expect(performance).toContainText('20 views');
  await performance.getByRole('link', { name: 'View in Analytics' }).click();
  await expect(page).toHaveURL(
    new RegExp(`/analytics/posts\\?postId=${postId}`),
    { timeout: 180000 },
  );
  await expect(page.getByTestId('analytics-posts-grid')).toContainText(
    'Selected destination',
    { timeout: 180000 },
  );
  const focusedReads = reportingReads.filter(
    (read) => read.query.postId === postId,
  );
  expect(focusedReads.some((read) => read.path.endsWith('/overview'))).toBe(
    true,
  );
  expect(
    focusedReads.filter((read) => read.path.endsWith('/top')).length,
  ).toBeGreaterThanOrEqual(2);
  for (const read of focusedReads) {
    expect(read.query).toMatchObject({
      startDate,
      endDate,
      platform: 'twitter',
      credentialId,
      brandId: 'brand-1',
    });
  }
  await expectNoErrorOverlay(page);
  await page.screenshot({
    path: testInfo.outputPath('reporting-selection-return.png'),
    fullPage: true,
  });
});
