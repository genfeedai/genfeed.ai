import { firstVisitTest as test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import { expectHeldList } from '../../utils/held-list-read';

test('discovery waits for all three feeds before showing an empty desk', async ({
  authenticatedPage: page,
}) => {
  await page.route('**/v1/social-sources/feed?**', (route) =>
    route.fulfill({
      json: {
        posts: [],
        sources: [],
        summary: { activeSources: 0, totalPosts: 0, totalSources: 0 },
      },
    }),
  );
  await page.route('**/v1/trends/videos?**', (route) =>
    route.fulfill({ json: { videos: [] } }),
  );
  await expectHeldList(page, {
    empty: page.getByText('Personalize your discovery feed', { exact: true }),
    endpoint: '/v1/trends/content',
    loading: page.getByTestId('desk-light-table-skeleton'),
    path: brandPath('/discovery/feed'),
    response: {
      items: [],
      summary: {
        connectedPlatforms: [],
        lockedPlatforms: [],
        totalItems: 0,
        totalTrends: 0,
      },
    },
  });
});
