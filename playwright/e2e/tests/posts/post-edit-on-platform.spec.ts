import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { PostsPage } from '../../pages/posts.page';

/**
 * E2E tests for editing a published post on its network from the post detail
 * page (/publishing/posts/[id]).
 *
 * CRITICAL: All tests use mocked API responses.
 * No real backend calls occur during tests.
 */
const publishedAt = '2026-12-01T09:00:00.000Z';

interface PublishedPostMock {
  externalId?: string;
  id: string;
  platform: string;
}

const mastodonPost: PublishedPostMock = {
  id: 'post-mastodon-edit',
  platform: 'mastodon',
};
const linkedinPost: PublishedPostMock = {
  id: 'post-linkedin-edit',
  platform: 'linkedin',
};
const facebookPhotoPost: PublishedPostMock = {
  externalId: '1001_2002',
  id: 'post-facebook-photo-edit',
  platform: 'facebook',
};
const facebookVideoPost: PublishedPostMock = {
  externalId: '3003',
  id: 'post-facebook-video-edit',
  platform: 'facebook',
};
const youtubePost: PublishedPostMock = {
  id: 'post-youtube-edit',
  platform: 'youtube',
};
const slackPost: PublishedPostMock = {
  id: 'post-slack-edit',
  platform: 'slack',
};
const ghostPost: PublishedPostMock = {
  id: 'post-ghost-edit',
  platform: 'ghost',
};
const googleBusinessPost: PublishedPostMock = {
  id: 'post-google-business-edit',
  platform: 'google_business',
};
const shopifyPost: PublishedPostMock = {
  id: 'post-shopify-edit',
  platform: 'shopify',
};
const redditPost: PublishedPostMock = {
  id: 'post-reddit-edit',
  platform: 'reddit',
};
const wordpressPost: PublishedPostMock = {
  id: 'post-wordpress-edit',
  platform: 'wordpress',
};
const xPost: PublishedPostMock = { id: 'post-x-edit', platform: 'twitter' };

test.describe('Post Detail — edit a published post on its network', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
  });

  async function mockPublishedPost(
    page: import('@playwright/test').Page,
    post: PublishedPostMock,
    state: { description: string },
    edits: Array<Record<string, unknown>>,
  ): Promise<void> {
    await page.route(
      `**/api.genfeed.ai/**/posts/${post.id}**`,
      async (route) => {
        const request = route.request();
        if (
          request.method() === 'POST' &&
          request.url().includes('/platform-edits')
        ) {
          const body = request.postDataJSON() as Record<string, unknown>;
          edits.push(body);
          state.description = String(body.description ?? state.description);
          await route.fulfill({
            body: JSON.stringify({
              description: state.description,
              label: null,
              platform: post.platform,
              postId: post.id,
              publishedUrl: 'https://mastodon.example/@a/1',
            }),
            contentType: 'application/json',
            status: 200,
          });
          return;
        }
        if (request.method() === 'GET') {
          await route.fulfill({
            body: JSON.stringify({
              data: {
                attributes: {
                  category: 'text',
                  createdAt: publishedAt,
                  description: state.description,
                  externalId: post.externalId ?? 'status-1',
                  label: '',
                  platform: post.platform,
                  publicationDate: publishedAt,
                  status: 'public',
                  targetExecutionState: 'published',
                  updatedAt: publishedAt,
                },
                id: post.id,
                type: 'posts',
              },
            }),
            contentType: 'application/json',
            status: 200,
          });
          return;
        }
        await route.continue();
      },
    );
  }

  test('edits the text on the network and shows the stored result', async ({
    authenticatedPage,
  }) => {
    const edits: Array<Record<string, unknown>> = [];
    const state = { description: '<p>Old text</p>' };
    await mockPublishedPost(authenticatedPage, mastodonPost, state, edits);

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(mastodonPost.id);

    const section = authenticatedPage.getByTestId('post-detail-platform-edit');
    await expect(section).toBeVisible({ timeout: 15000 });

    await section.getByRole('button', { name: 'Edit post' }).click();
    const text = section.getByLabel('Post text');
    await expect(text).toHaveValue('Old text');
    await text.fill('Fixed text');
    await section.getByRole('button', { name: /Update on/ }).click();

    await expect
      .poll(() => edits)
      .toEqual([{ description: '<p>Fixed text</p>' }]);
    await expect(section.getByLabel('Post text')).toHaveCount(0);
  });

  test('edits a LinkedIn post text without a title field', async ({
    authenticatedPage,
  }) => {
    const edits: Array<Record<string, unknown>> = [];
    const state = { description: '<p>Old LinkedIn text</p>' };
    await mockPublishedPost(authenticatedPage, linkedinPost, state, edits);

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(linkedinPost.id);

    const section = authenticatedPage.getByTestId('post-detail-platform-edit');
    await expect(section).toBeVisible({ timeout: 15000 });

    await section.getByRole('button', { name: 'Edit post' }).click();
    await expect(section.getByLabel('Title')).toHaveCount(0);
    await section.getByLabel('Post text').fill('Fixed LinkedIn text');
    await section.getByRole('button', { name: 'Update on LinkedIn' }).click();

    await expect
      .poll(() => edits)
      .toEqual([{ description: '<p>Fixed LinkedIn text</p>' }]);
  });

  test('edits the text of a Facebook Page post', async ({
    authenticatedPage,
  }) => {
    const edits: Array<Record<string, unknown>> = [];
    const state = { description: '<p>Old Facebook text</p>' };
    await mockPublishedPost(authenticatedPage, facebookPhotoPost, state, edits);

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(facebookPhotoPost.id);

    const section = authenticatedPage.getByTestId('post-detail-platform-edit');
    await expect(section).toBeVisible({ timeout: 15000 });

    await section.getByRole('button', { name: 'Edit post' }).click();
    await expect(section.getByLabel('Title')).toHaveCount(0);
    await section.getByLabel('Post text').fill('Fixed Facebook text');
    await section.getByRole('button', { name: 'Update on Facebook' }).click();

    await expect
      .poll(() => edits)
      .toEqual([{ description: '<p>Fixed Facebook text</p>' }]);
    await expect(section.getByLabel('Post text')).toHaveCount(0);
    // The page shows the new text without a reload.
    const preview = authenticatedPage.getByTestId('preview-card');
    await expect(preview).toContainText('Fixed Facebook text');
    await expect(preview).not.toContainText('Old Facebook text');
  });

  test('says a Facebook video cannot be edited and offers no button', async ({
    authenticatedPage,
  }) => {
    await mockPublishedPost(
      authenticatedPage,
      facebookVideoPost,
      { description: '<p>About the video</p>' },
      [],
    );

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(facebookVideoPost.id);

    const section = authenticatedPage.getByTestId('post-detail-platform-edit');
    await expect(section).toContainText(
      'Facebook does not let apps change the text of a published video.',
      { timeout: 15000 },
    );
    await expect(section.getByRole('button')).toHaveCount(0);
  });

  test('edits a YouTube video title and description', async ({
    authenticatedPage,
  }) => {
    const edits: Array<Record<string, unknown>> = [];
    const state = { description: '<p>About the video</p>' };
    await mockPublishedPost(authenticatedPage, youtubePost, state, edits);

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(youtubePost.id);

    const section = authenticatedPage.getByTestId('post-detail-platform-edit');
    await expect(section).toBeVisible({ timeout: 15000 });

    await section.getByRole('button', { name: 'Edit post' }).click();
    await section.getByLabel('Title').fill('New video title');
    await section.getByLabel('Post text').fill('New description');
    await section.getByRole('button', { name: 'Update on YouTube' }).click();

    await expect
      .poll(() => edits)
      .toEqual([
        { description: '<p>New description</p>', label: 'New video title' },
      ]);
  });

  test('edits a Slack message text without a title field', async ({
    authenticatedPage,
  }) => {
    const edits: Array<Record<string, unknown>> = [];
    const state = { description: '<p>Old Slack text</p>' };
    await mockPublishedPost(authenticatedPage, slackPost, state, edits);

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(slackPost.id);

    const section = authenticatedPage.getByTestId('post-detail-platform-edit');
    await expect(section).toBeVisible({ timeout: 15000 });

    await section.getByRole('button', { name: 'Edit post' }).click();
    await expect(section.getByLabel('Title')).toHaveCount(0);
    await section.getByLabel('Post text').fill('Fixed Slack text');
    await section.getByRole('button', { name: 'Update on Slack' }).click();

    await expect
      .poll(() => edits)
      .toEqual([{ description: '<p>Fixed Slack text</p>' }]);
  });

  test('edits a Ghost post title and text', async ({ authenticatedPage }) => {
    const edits: Array<Record<string, unknown>> = [];
    const state = { description: '<p>Old Ghost article</p>' };
    await mockPublishedPost(authenticatedPage, ghostPost, state, edits);

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(ghostPost.id);

    const section = authenticatedPage.getByTestId('post-detail-platform-edit');
    await expect(section).toBeVisible({ timeout: 15000 });

    await section.getByRole('button', { name: 'Edit post' }).click();
    await section.getByLabel('Title').fill('New Ghost title');
    await section.getByLabel('Post text').fill('Fixed Ghost article');
    await section.getByRole('button', { name: /Update on/ }).click();

    await expect
      .poll(() => edits)
      .toEqual([
        { description: '<p>Fixed Ghost article</p>', label: 'New Ghost title' },
      ]);
  });

  test('edits a Shopify product title and text', async ({
    authenticatedPage,
  }) => {
    const edits: Array<Record<string, unknown>> = [];
    const state = { description: '<p>Old product text</p>' };
    await mockPublishedPost(authenticatedPage, shopifyPost, state, edits);

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(shopifyPost.id);

    const section = authenticatedPage.getByTestId('post-detail-platform-edit');
    await expect(section).toBeVisible({ timeout: 15000 });

    await section.getByRole('button', { name: 'Edit post' }).click();
    await section.getByLabel('Title').fill('New product title');
    await section.getByLabel('Post text').fill('Fixed product text');
    await section.getByRole('button', { name: /Update on/ }).click();

    await expect
      .poll(() => edits)
      .toEqual([
        {
          description: '<p>Fixed product text</p>',
          label: 'New product title',
        },
      ]);
  });

  test('edits a Google Business update text without a title field', async ({
    authenticatedPage,
  }) => {
    const edits: Array<Record<string, unknown>> = [];
    const state = { description: '<p>Old update</p>' };
    await mockPublishedPost(
      authenticatedPage,
      googleBusinessPost,
      state,
      edits,
    );

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(googleBusinessPost.id);

    const section = authenticatedPage.getByTestId('post-detail-platform-edit');
    await expect(section).toBeVisible({ timeout: 15000 });

    await section.getByRole('button', { name: 'Edit post' }).click();
    await expect(section.getByLabel('Title')).toHaveCount(0);
    await section.getByLabel('Post text').fill('Fixed update');
    await section.getByRole('button', { name: /Update on/ }).click();

    await expect
      .poll(() => edits)
      .toEqual([{ description: '<p>Fixed update</p>' }]);
  });

  test('edits a Reddit text post body without a title field', async ({
    authenticatedPage,
  }) => {
    const edits: Array<Record<string, unknown>> = [];
    const state = { description: '<p>Old Reddit text</p>' };
    await mockPublishedPost(authenticatedPage, redditPost, state, edits);

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(redditPost.id);

    const section = authenticatedPage.getByTestId('post-detail-platform-edit');
    await expect(section).toBeVisible({ timeout: 15000 });

    await section.getByRole('button', { name: 'Edit post' }).click();
    await expect(section.getByLabel('Title')).toHaveCount(0);
    await section.getByLabel('Post text').fill('Fixed Reddit text');
    await section.getByRole('button', { name: 'Update on Reddit' }).click();

    await expect
      .poll(() => edits)
      .toEqual([{ description: '<p>Fixed Reddit text</p>' }]);
  });

  test('edits a WordPress post title and body', async ({
    authenticatedPage,
  }) => {
    const edits: Array<Record<string, unknown>> = [];
    const state = { description: '<p>Old article</p>' };
    await mockPublishedPost(authenticatedPage, wordpressPost, state, edits);

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(wordpressPost.id);

    const section = authenticatedPage.getByTestId('post-detail-platform-edit');
    await expect(section).toBeVisible({ timeout: 15000 });

    await section.getByRole('button', { name: 'Edit post' }).click();
    await section.getByLabel('Title').fill('New article title');
    await section.getByLabel('Post text').fill('Fixed article');
    await section.getByRole('button', { name: 'Update on WordPress' }).click();

    await expect
      .poll(() => edits)
      .toEqual([
        { description: '<p>Fixed article</p>', label: 'New article title' },
      ]);
  });

  test('offers no edit on a network without an edit call', async ({
    authenticatedPage,
  }) => {
    await mockPublishedPost(
      authenticatedPage,
      xPost,
      { description: '<p>Live on X</p>' },
      [],
    );

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(xPost.id);

    await expect(
      authenticatedPage.getByTestId('post-detail-published'),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      authenticatedPage.getByTestId('post-detail-platform-edit'),
    ).toHaveCount(0);
  });
});
