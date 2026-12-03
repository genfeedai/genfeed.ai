import { firstVisitTest as test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import { expectHeldList } from '../../utils/held-list-read';

test('RSS sources wait for the first list before offering Add Source', async ({
  authenticatedPage: page,
}) => {
  await expectHeldList(page, {
    action: page.getByRole('button', { name: 'Add Source', exact: true }),
    empty: page.getByText('No RSS sources yet', { exact: true }),
    endpoint: '/v1/rss-sources',
    loading: page.getByRole('status', { name: 'Loading table' }),
    path: brandPath('/settings/rss-sources'),
    response: { data: [] },
  });
});
