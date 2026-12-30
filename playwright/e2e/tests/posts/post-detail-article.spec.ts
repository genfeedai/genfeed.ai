import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { testPosts } from '../../fixtures/test-data.fixture';
import { PostsPage } from '../../pages/posts.page';

/**
 * An X Article written by an agent is stored as Markdown. Its page shows it
 * formatted, in the editor and in the preview, the way X publishes it.
 *
 * All API calls are mocked.
 */
test('shows an X Article formatted in the editor and the preview', async ({
  authenticatedPage: page,
}) => {
  const post = testPosts[0];
  const description = [
    'Follower count is the lowest-signal metric left on the internet.',
    'Six days ago, a channel uploaded a *three-minute* fan scene.',
    '## One Channel, Eight Days Apart',
    '| Upload date | Length | Views |\n|---|---|---:|\n| Oct 19 | 6:59 | 113,505 |\n| Dec 23 | 3:09 | 2,405,777 |',
    '**Timing without craft is clickbait.** You win the first click.',
    '```text\nStage 3: frame QA\n- Save qa/clip-check-<shot_id>.png\n- Stop and wait\n```',
  ].join('\n\n');

  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await page.route(`**/api.genfeed.ai/**/posts/${post.id}**`, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.abort();
      return;
    }
    await route.fulfill({
      body: JSON.stringify({
        data: {
          attributes: {
            category: post.category,
            createdAt: new Date().toISOString(),
            description,
            label: '4,040 Subscribers, 2.4 Million Views',
            platform: 'twitter',
            scheduledDate: null,
            status: post.status,
            targetSettings: { postFormat: 'article' },
            updatedAt: new Date().toISOString(),
          },
          id: post.id,
          type: 'posts',
        },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  await new PostsPage(page).gotoPostDetail(post.id);

  const editor = page.locator('.ProseMirror').first();
  const preview = page.getByTestId('preview-card').first();
  for (const surface of [editor, preview]) {
    await expect(
      surface.getByRole('heading', { name: 'One Channel, Eight Days Apart' }),
    ).toBeVisible();
    await expect(surface.locator('table')).toContainText('2,405,777');
    await expect(surface.locator('pre')).toContainText(
      'clip-check-<shot_id>.png',
    );
  }
});
