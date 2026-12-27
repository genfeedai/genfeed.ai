import { firstVisitTest as test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import { expectHeldList } from '../../utils/held-list-read';

test('RSS feeds wait for the first list before offering Add feed', async ({
  authenticatedPage: page,
}) => {
  await expectHeldList(page, {
    action: page.getByRole('button', { name: 'Add feed', exact: true }),
    empty: page.getByText('No RSS feeds yet', { exact: true }),
    endpoint: '/v1/rss-sources',
    loading: page.getByRole('status', { name: 'Loading table' }),
    path: brandPath('/discovery/news/feeds'),
    response: { data: [] },
  });
});
