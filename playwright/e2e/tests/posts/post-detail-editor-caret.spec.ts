import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { testPosts } from '../../fixtures/test-data.fixture';
import { PostsPage } from '../../pages/posts.page';

/**
 * Typing in the middle of a post body on /publishing/posts/[id] keeps the
 * caret where the writer is. A body with a line break used to be handed back
 * to the editor rewritten after every keystroke, which reset the document and
 * threw the caret to the end.
 *
 * All API calls are mocked.
 */
test.describe('Post detail editor caret', () => {
  const post = testPosts[0];
  const description =
    'First line of the draft\nsecond line of the draft\n\nA closing paragraph.';

  test('keeps the caret after the typed letters', async ({
    authenticatedPage: page,
  }) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await page.route(
      `**/api.genfeed.ai/**/posts/${post.id}**`,
      async (route) => {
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
                label: post.label,
                platform: post.platform,
                scheduledDate: null,
                status: post.status,
                totalComments: 0,
                totalLikes: 0,
                totalViews: 0,
                updatedAt: new Date().toISOString(),
              },
              id: post.id,
              type: 'posts',
            },
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    await new PostsPage(page).gotoPostDetail(post.id);

    const editor = page.locator('.ProseMirror').first();
    await expect(editor).toContainText('First line of the draft');

    // Caret after "First" in the first line, then type without pausing.
    await editor.locator('p').first().click();
    await page.keyboard.press('Control+Home');
    for (let step = 0; step < 'First'.length; step += 1) {
      await page.keyboard.press('ArrowRight');
    }
    await page.keyboard.type('ABCDEFGH');

    await expect(editor.locator('p').first()).toContainText(
      'FirstABCDEFGH line of the draft',
    );
    await expect(editor.locator('p').nth(1)).toHaveText('A closing paragraph.');

    // The caret sits right after the last typed letter, in the first
    // paragraph, not at the end of the post.
    const caret = await page.evaluate(() => {
      const selection = window.getSelection();
      return {
        offset: selection?.anchorOffset ?? -1,
        text: selection?.anchorNode?.textContent ?? '',
      };
    });
    expect(caret.text).toBe('FirstABCDEFGH line of the draft');
    expect(caret.offset).toBe('FirstABCDEFGH'.length);

    await page.keyboard.type('!');
    await expect(editor.locator('p').first()).toContainText(
      'FirstABCDEFGH! line of the draft',
    );
  });
});
