import { firstVisitTest as test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import { expectHeldList } from '../../utils/held-list-read';

test('insights keep the list skeleton until the response settles', async ({
  authenticatedPage: page,
}) => {
  const card = page.getByTestId('insight-list-card');
  await expectHeldList(page, {
    empty: card.getByText('No insights yet'),
    endpoint: '/v1/insights',
    loading: card.locator('[data-slot="skeleton"]').first(),
    path: brandPath('/analytics/insights'),
    response: { data: [] },
  });
});
