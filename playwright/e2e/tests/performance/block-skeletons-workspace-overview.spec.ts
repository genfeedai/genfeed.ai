import { mockAnalyticsData } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  expectBlockWithinShiftBudget,
  holdRequests,
  measureBlock,
} from '../../utils/block-skeleton-helpers';

const ROUTE = '/test-org/brand-1/workspace/overview';

// Read enough history to deduplicate outcomes, then show five rows.
function isHomeActivityRead(url: URL): boolean {
  return (
    url.pathname.endsWith('/activities') &&
    url.searchParams.get('limit') === '50' &&
    url.searchParams.has('brandId')
  );
}

// A block's height follows its data, so the shift budget is measured against a
// block with as many rows as the skeleton reserves (five).
function recentActivities() {
  const keys = [
    'video-generated',
    'image-generated',
    'video-generated',
    'image-generated',
    'video-generated',
  ];
  return {
    data: keys.map((key, index) => ({
      attributes: {
        createdAt: new Date(Date.now() - index * 3_600_000).toISOString(),
        isRead: index > 0,
        key,
        source: key.replace('-generated', '-generate'),
        value: '',
      },
      id: `e2e-activity-${index}`,
      type: 'activities',
    })),
    meta: { page: 1, pageSize: keys.length, totalCount: keys.length },
  };
}

test.describe('Workspace overview — block skeletons', () => {
  test.setTimeout(90_000);

  test('shows action and activity titles and fills each block independently', async ({
    authenticatedPage: page,
  }) => {
    await mockAnalyticsData(page);
    await page.route(
      (url) => isHomeActivityRead(url),
      (route) =>
        route.fulfill({
          body: JSON.stringify(recentActivities()),
          contentType: 'application/json',
          status: 200,
        }),
    );
    const held = await holdRequests(page, (url) => isHomeActivityRead(url));

    await page.goto(ROUTE, { waitUntil: 'domcontentloaded' });
    await held.whenHeld;

    const activity = page.getByTestId('operational-home-activity');
    await expect(
      activity.getByRole('heading', { name: 'Recent activity' }),
    ).toBeVisible();
    await expect(
      page
        .getByTestId('operational-home-needs-you')
        .getByRole('heading', { name: 'Attention queue' }),
    ).toBeVisible();
    await expect(
      activity.locator('[data-slot="skeleton"]').first(),
    ).toBeVisible();

    const modules = activity.getByRole('group', { name: 'Activity modules' });
    await expect(modules).toBeVisible();
    const whileLoading = await measureBlock(activity);
    held.release();
    await expect(activity.locator('[data-slot="skeleton"]')).toHaveCount(0);
    await expect(modules).toBeVisible();
    await expectBlockWithinShiftBudget(
      whileLoading,
      await measureBlock(activity),
    );
  });

  test('shows a published post row as plain text, never its stored HTML', async ({
    authenticatedPage: page,
  }) => {
    await mockAnalyticsData(page);
    await page.route(
      (url) => isHomeActivityRead(url),
      (route) =>
        route.fulfill({
          body: JSON.stringify({
            data: [
              {
                attributes: {
                  createdAt: new Date().toISOString(),
                  entityId: 'e2e-post-1',
                  entityModel: 'post',
                  isRead: true,
                  key: 'post-lifecycle-transition',
                  postGroup: {
                    eventIds: ['e2e-activity-post'],
                    postId: 'e2e-post-1',
                    status: 'published',
                    steps: [],
                  },
                  preview: {
                    kind: 'post',
                    platform: 'youtube',
                    text: '<p>Synthetic test &amp; demo.</p>',
                  },
                  source: 'post',
                  value: '',
                },
                id: 'e2e-activity-post',
                type: 'activities',
              },
            ],
            meta: { page: 1, pageSize: 1, totalCount: 1 },
          }),
          contentType: 'application/json',
          status: 200,
        }),
    );

    await page.goto(ROUTE, { waitUntil: 'domcontentloaded' });

    const row = page
      .getByTestId('operational-home-activity')
      .getByTestId('operational-home-activity-row')
      .first();
    await expect(row).toContainText('Synthetic test & demo.');
    await expect(row).not.toContainText('<p>');
  });
});
