import path from 'node:path';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { testPosts } from '../../fixtures/test-data.fixture';
import { PostsPage } from '../../pages/posts.page';
import { brandPath } from '../../utils/app-chrome';

/**
 * E2E tests for post detail (parameterized /publishing/posts/[id]).
 *
 * CRITICAL: All tests use mocked API responses.
 * No real backend calls occur during tests.
 *
 * Tests verify that navigating to a specific post by ID loads correctly.
 */
test.describe('Post Detail — /publishing/posts/[id]', () => {
  const post = testPosts[0];

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });

    // Mock post detail endpoint
    await authenticatedPage.route(
      `**/api.genfeed.ai/**/posts/${post.id}**`,
      async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            body: JSON.stringify({
              data: {
                attributes: {
                  category: post.category,
                  createdAt: new Date().toISOString(),
                  description: post.description,
                  label: post.label,
                  platform: post.platform,
                  scheduledDate: post.scheduledDate,
                  status: post.status,
                  totalComments: post.totalComments,
                  totalLikes: post.totalLikes,
                  totalViews: post.totalViews,
                  updatedAt: new Date().toISOString(),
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

    // Mock posts list endpoint. It is registered after the detail mock, so it
    // runs first for every post URL: a read of one post goes on to the detail
    // mock above, or it would get a collection and fail to parse.
    await authenticatedPage.route(
      '**/api.genfeed.ai/**/posts**',
      async (route) => {
        if (
          new URL(route.request().url()).pathname.endsWith(`/posts/${post.id}`)
        ) {
          await route.fallback();
          return;
        }
        if (route.request().method() === 'GET') {
          await route.fulfill({
            body: JSON.stringify({
              data: testPosts.map((p) => ({
                attributes: {
                  category: p.category,
                  createdAt: new Date().toISOString(),
                  description: p.description,
                  label: p.label,
                  platform: p.platform,
                  scheduledDate: p.scheduledDate,
                  status: p.status,
                  totalComments: p.totalComments,
                  totalLikes: p.totalLikes,
                  totalViews: p.totalViews,
                  updatedAt: new Date().toISOString(),
                },
                id: p.id,
                type: 'posts',
              })),
              meta: { totalCount: testPosts.length },
            }),
            contentType: 'application/json',
            status: 200,
          });
          return;
        }
        await route.continue();
      },
    );
  });

  test('should load post detail page by ID', async ({ authenticatedPage }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(post.id);

    await expect(authenticatedPage).toHaveURL(new RegExp(`posts/${post.id}`));
    await expect(postsPage.mainContent).toBeVisible({ timeout: 15000 });
  });

  test('puts the "..." menu on the title row, with no row under it', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(post.id);

    // The post has no search, so the page header has one row: the title on
    // the left, the "..." menu right of it on the same line.
    const header = authenticatedPage.getByTestId('page-header');
    const title = header.getByTestId('page-header-title');
    const more = header
      .getByTestId('page-header-actions')
      .getByRole('button', { exact: true, name: 'More actions' });
    await expect(title).toBeVisible({ timeout: 15000 });
    await expect(more).toBeVisible();

    const titleBox = await title.boundingBox();
    const moreBox = await more.boundingBox();
    expect(titleBox).not.toBeNull();
    expect(moreBox).not.toBeNull();
    expect(moreBox?.x ?? 0).toBeGreaterThan(
      (titleBox?.x ?? 0) + (titleBox?.width ?? 0) - 1,
    );
    expect(Math.abs((moreBox?.y ?? 0) - (titleBox?.y ?? 0))).toBeLessThan(24);
    expect(
      (await header.getByTestId('page-header-tools').boundingBox())?.height ??
        0,
    ).toBeLessThan(2);
  });

  test('should read the post once before it renders', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);
    const postReads: string[] = [];
    authenticatedPage.on('request', (request) => {
      const { pathname } = new URL(request.url());
      // The API read only: the page navigation to /publishing/posts/<id> also
      // ends in /posts/<id> and is not a read of the post.
      if (request.method() === 'GET' && pathname === `/v1/posts/${post.id}`) {
        postReads.push(pathname);
      }
    });

    await postsPage.gotoPostDetail(post.id);
    await expect(postsPage.mainContent).toBeVisible({ timeout: 15000 });
    await expect(
      authenticatedPage.getByTestId('post-detail-skeleton'),
    ).toHaveCount(0);

    // One read serves both the editor choice and the editor itself.
    expect(postReads).toHaveLength(1);
  });

  test('should not redirect away from post detail', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(post.id);

    const url = authenticatedPage.url();
    expect(url).toContain(`posts/${post.id}`);
    expect(url).not.toContain('/login');
  });

  test('should load a scheduled post detail', async ({ authenticatedPage }) => {
    const scheduledPost = testPosts[1];

    // Mock this specific post's detail endpoint
    await authenticatedPage.route(
      `**/api.genfeed.ai/**/posts/${scheduledPost.id}**`,
      async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            body: JSON.stringify({
              data: {
                attributes: {
                  category: scheduledPost.category,
                  createdAt: new Date().toISOString(),
                  description: scheduledPost.description,
                  label: scheduledPost.label,
                  platform: scheduledPost.platform,
                  scheduledDate: scheduledPost.scheduledDate,
                  status: scheduledPost.status,
                  totalComments: scheduledPost.totalComments,
                  totalLikes: scheduledPost.totalLikes,
                  totalViews: scheduledPost.totalViews,
                  updatedAt: new Date().toISOString(),
                },
                id: scheduledPost.id,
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

    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(scheduledPost.id);

    await expect(authenticatedPage).toHaveURL(
      new RegExp(`posts/${scheduledPost.id}`),
    );
    await expect(postsPage.mainContent).toBeVisible({ timeout: 15000 });
  });

  test('should load a published post detail', async ({ authenticatedPage }) => {
    const publishedPost = testPosts[2];

    // Mock this specific post's detail endpoint
    await authenticatedPage.route(
      `**/api.genfeed.ai/**/posts/${publishedPost.id}**`,
      async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            body: JSON.stringify({
              data: {
                attributes: {
                  category: publishedPost.category,
                  createdAt: new Date().toISOString(),
                  description: publishedPost.description,
                  label: publishedPost.label,
                  platform: publishedPost.platform,
                  scheduledDate: publishedPost.scheduledDate,
                  status: publishedPost.status,
                  totalComments: publishedPost.totalComments,
                  totalLikes: publishedPost.totalLikes,
                  totalViews: publishedPost.totalViews,
                  updatedAt: new Date().toISOString(),
                },
                id: publishedPost.id,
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

    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(publishedPost.id);

    await expect(authenticatedPage).toHaveURL(
      new RegExp(`posts/${publishedPost.id}`),
    );
    await expect(postsPage.mainContent).toBeVisible({ timeout: 15000 });
  });

  test('should render post detail on mobile viewport', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 667, width: 375 });

    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(post.id);

    await expect(authenticatedPage).toHaveURL(new RegExp(`posts/${post.id}`));
  });
});

test.describe('Post Detail — attached media', () => {
  const post = testPosts[0];
  const videoId = 'ingredient-video-001';
  const videoUrl = 'https://cdn.genfeed.ai/ingredients/videos/e2e-video.mp4';
  const videoFixture = path.join(
    process.cwd(),
    'playwright/e2e/fixtures/media/studio-clip.mp4',
  );

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });

    // The CDN answers 403 for a key it does not hold. A video that fails to
    // load is replaced by the placeholder, so the file has to be served.
    await authenticatedPage.route(videoUrl, async (route) => {
      await route.fulfill({ contentType: 'video/mp4', path: videoFixture });
    });

    // The post carries one video through the `ingredients` relationship, with
    // the media grant the API issues in place of a stored URL. Categories are
    // the persisted `VIDEO` label, which is what the viewer matches on.
    await authenticatedPage.route(
      createPlaywrightMockApiRoutePattern(`posts/${post.id}(?:\\?.*)?$`),
      async (route) => {
        if (route.request().method() !== 'GET') {
          await route.continue();
          return;
        }
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                category: 'VIDEO',
                createdAt: new Date().toISOString(),
                description: post.description,
                label: post.label,
                platform: post.platform,
                scheduledDate: post.scheduledDate,
                status: post.status,
                updatedAt: new Date().toISOString(),
              },
              id: post.id,
              relationships: {
                ingredients: { data: [{ id: videoId, type: 'ingredients' }] },
              },
              type: 'posts',
            },
            included: [
              {
                attributes: {
                  category: 'VIDEO',
                  cdnUrl: videoUrl,
                  ingredientUrl: videoUrl,
                  // A 9:16 reel: the preview must follow it, not a fixed box.
                  metadataHeight: 1920,
                  metadataWidth: 1080,
                  mediaDelivery: {
                    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
                    id: videoId,
                    purpose: 'preview',
                    state: 'READY',
                    url: videoUrl,
                  },
                },
                id: videoId,
                type: 'ingredients',
              },
            ],
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );
  });

  test('should size the preview of an attached video to its own aspect ratio', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(post.id);

    const tile = authenticatedPage.getByTestId(
      `platform-preview-media-${videoId}`,
    );
    await expect(tile).toBeVisible({ timeout: 15000 });

    const box = await tile.boundingBox();
    expect(box).not.toBeNull();
    // 9:16 is 0.5625; a square or landscape box would be 1 or more.
    expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(9 / 16, 1);
  });

  test('should show a frame of an attached video in the media row, not the placeholder', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(post.id);

    const strip = authenticatedPage.getByRole('list', {
      name: 'Attached media',
    });
    await expect(strip).toBeVisible({ timeout: 15000 });
    // A video with no stored thumbnail is drawn from its own first frame.
    await expect(strip.locator('video')).toHaveAttribute(
      'src',
      new RegExp(`^${videoUrl}`),
    );
    await expect(strip.locator('img')).toHaveCount(0);
  });

  test('should not offer an illustration on a post that carries a video', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(post.id);

    // The footer is there (it holds the media control) but an illustration
    // would replace the video with a still image.
    await expect(
      authenticatedPage.getByRole('button', { name: 'Change media (1)' }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      authenticatedPage.getByRole('button', { name: 'Generate illustration' }),
    ).toHaveCount(0);
  });

  test('should open an attached video in the lightbox', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(post.id);

    await authenticatedPage
      .getByRole('button', { name: 'Open media 1' })
      .click({ timeout: 15000 });

    const lightbox = authenticatedPage.getByRole('dialog');
    await expect(lightbox).toBeVisible();
    await expect(
      lightbox.getByLabel('Media lightbox video', { exact: true }),
    ).toHaveAttribute('src', videoUrl);

    await authenticatedPage.keyboard.press('Escape');
    await expect(lightbox).toBeHidden();
  });
});

test.describe('Post Detail — account links', () => {
  const post = testPosts[1];
  const credentialId = 'credential-x-genfeed';

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });

    // A scheduled X post with its connected account sideloaded.
    await authenticatedPage.route(
      createPlaywrightMockApiRoutePattern(`posts/${post.id}(?:\\?.*)?$`),
      async (route) => {
        if (route.request().method() !== 'GET') {
          await route.continue();
          return;
        }
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                category: 'text',
                createdAt: new Date().toISOString(),
                description: post.description,
                label: post.label,
                platform: 'twitter',
                scheduledDate: post.scheduledDate,
                status: post.status,
                updatedAt: new Date().toISOString(),
              },
              id: post.id,
              relationships: {
                credential: { data: { id: credentialId, type: 'credentials' } },
              },
              type: 'posts',
            },
            included: [
              {
                attributes: {
                  externalHandle: 'GenfeedAI',
                  externalName: 'Genfeed.ai',
                  platform: 'TWITTER',
                },
                id: credentialId,
                type: 'credentials',
              },
            ],
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );
  });

  test('opens the brand page from the name and the X profile from the handle', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(post.id);

    const destination = authenticatedPage.getByTestId('post-destination');
    await expect(
      destination.getByRole('link', { name: 'Genfeed.ai' }),
    ).toHaveAttribute('href', brandPath(APP_ROUTES.SETTINGS.PROFILE));

    const handle = destination.getByRole('link', { name: '@GenfeedAI' });
    await expect(handle).toHaveAttribute('href', 'https://x.com/GenfeedAI');
    await expect(handle).toHaveAttribute('target', '_blank');
    await expect(handle).toHaveAttribute('rel', /noopener/);
  });
});

test.describe('Post Detail — a published post with comments', () => {
  const postId = 'post-published-with-comments';
  const commentId = 'post-published-comment-1';
  const postText = 'Shipping the new studio today';
  const commentText = 'Try it now: genfeed.ai';

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });

    const publishedAt = new Date(Date.now() - 3_600_000).toISOString();
    await authenticatedPage.route(
      `**/api.genfeed.ai/**/posts/${postId}**`,
      async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback();
          return;
        }
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                category: 'text',
                createdAt: publishedAt,
                description: postText,
                label: 'Studio launch',
                platform: 'linkedin',
                publicationDate: publishedAt,
                status: 'public',
                totalComments: 4,
                totalLikes: 12,
                totalViews: 340,
                updatedAt: publishedAt,
              },
              id: postId,
              relationships: {
                children: { data: [{ id: commentId, type: 'posts' }] },
              },
              type: 'posts',
            },
            included: [
              {
                attributes: {
                  category: 'text',
                  createdAt: publishedAt,
                  description: commentText,
                  order: 1,
                  platform: 'linkedin',
                  publicationDate: publishedAt,
                  status: 'public',
                  updatedAt: publishedAt,
                },
                id: commentId,
                type: 'posts',
              },
            ],
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );
  });

  test('nests the comment under the post instead of drawing a second post card', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(postId);

    const published = authenticatedPage.getByTestId('post-detail-published');
    await expect(published).toBeVisible({ timeout: 15000 });
    await expect(published.getByText(postText)).toBeVisible();

    const comments = published.getByTestId('post-detail-comments');
    await expect(comments).toBeVisible();
    await expect(comments.getByTestId('post-detail-comment')).toHaveCount(1);
    await expect(comments).toContainText(commentText);
  });

  test('shows engagement once, in the Performance cards', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(postId);

    const published = authenticatedPage.getByTestId('post-detail-published');
    await expect(
      published.getByRole('region', { name: 'Performance' }),
    ).toBeVisible({ timeout: 15000 });

    // The post card is the post as it went out: no mock icon row and no
    // character counter repeating what the cards above already say.
    const thread = published.getByRole('region', { name: 'Published thread' });
    await expect(thread.locator('svg.lucide-heart')).toHaveCount(0);
    await expect(thread.locator('svg.lucide-bookmark')).toHaveCount(0);
    await expect(published.getByText(/\d+\s*\/\s*\d+/)).toHaveCount(0);
  });

  test('keeps the details and the profile switch in the sidebar', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(postId);

    const details = authenticatedPage.getByTestId('post-published-details');
    await expect(details).toBeVisible({ timeout: 15000 });
    await expect(
      details.getByText('Show on my public Genfeed profile'),
    ).toBeVisible();
  });
});

test.describe('Post Detail — a failed channel of the same release', () => {
  const linkedinPostId = 'post-linkedin-published';
  const xPostId = 'post-x-failed';
  const releaseId = 'release-two-channels';
  const spendCapMessage =
    'Request failed with code 403 - Forbidden: Your monthly spend cap has been reached.';

  async function mockFailedChannel(
    authenticatedPage: Page,
    error: { code: string; isRetryable: boolean; message: string },
  ) {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });

    // The page the person opened: the channel that published.
    await authenticatedPage.route(
      `**/api.genfeed.ai/**/posts/${linkedinPostId}`,
      async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback();
          return;
        }
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                category: 'text',
                createdAt: new Date().toISOString(),
                description: 'Same content on two channels',
                groupId: releaseId,
                label: 'Two channels',
                platform: 'linkedin',
                publishedAt: new Date().toISOString(),
                status: 'public',
                updatedAt: new Date().toISOString(),
              },
              id: linkedinPostId,
              type: 'posts',
            },
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    // Its release: LinkedIn published, X failed.
    const target = (id: string, platform: string, state: string) => ({
      attributes: {
        analytics: { snapshot: null, state: 'unavailable' },
        credentialId: `credential-${id}`,
        error: state === 'failed' ? error : null,
        executionState: state,
        platform,
        releaseId,
        settings: {},
        source: 'manual',
        validationIssues: [],
        validationState: 'valid',
      },
      id,
      type: 'channel-target',
    });
    const targets = [
      target(linkedinPostId, 'linkedin', 'published'),
      target(xPostId, 'twitter', 'failed'),
    ];
    await authenticatedPage.route(
      `**/api.genfeed.ai/**/post-groups/${releaseId}`,
      async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback();
          return;
        }
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                baseContent: 'Same content on two channels',
                media: [],
                status: 'partially-published',
                timezone: 'Europe/Paris',
                title: 'Two channels',
              },
              id: releaseId,
              relationships: {
                targets: {
                  data: targets.map(({ id }) => ({
                    id,
                    type: 'channel-target',
                  })),
                },
              },
              type: 'release-group',
            },
            included: targets,
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );
  }

  test('explains the X spend cap without retrying the failed channel', async ({
    authenticatedPage,
  }) => {
    await mockFailedChannel(authenticatedPage, {
      code: 'provider_credits_depleted',
      isRetryable: false,
      message: spendCapMessage,
    });
    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(linkedinPostId);

    const row = authenticatedPage.getByTestId(
      `post-needs-you-row-failed-target-${xPostId}`,
    );
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row).toContainText('monthly spend cap has been reached');
    await expect(row).toHaveAttribute('role', 'alert');
    await expect(row).toHaveClass(/text-destructive/);

    await expect(row).toContainText('Check the provider quota');
    await expect(
      row.getByRole('button', { name: 'Retry publish' }),
    ).toHaveCount(0);
  });

  test('shows the failed X channel with its error and retries it from the published post', async ({
    authenticatedPage,
  }) => {
    await mockFailedChannel(authenticatedPage, {
      code: 'provider_timeout',
      isRetryable: true,
      message: 'Provider timed out.',
    });
    const retried: string[] = [];
    await authenticatedPage.route(
      `**/api.genfeed.ai/**/posts/${xPostId}/retry`,
      async (route) => {
        retried.push(route.request().method());
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: { status: 'scheduled' },
              id: xPostId,
              type: 'posts',
            },
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(linkedinPostId);

    const row = authenticatedPage.getByTestId(
      `post-needs-you-row-failed-target-${xPostId}`,
    );
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row).toContainText('Provider timed out.');
    await expect(row).toHaveAttribute('role', 'alert');
    await expect(row).toHaveClass(/text-destructive/);

    await row.getByRole('button', { name: 'Retry publish' }).click();

    await expect.poll(() => retried).toEqual(['POST']);
  });
});

test.describe('Content desk — an id nothing owns', () => {
  const missingId = '000000000000000000000000';

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });

    // A clean 404 on every table the desk probes (post, article, newsletter).
    // Scoped to the API host: the page's own URL ends in `/posts/<id>` too, and
    // an unscoped pattern answered the navigation with the 404 body.
    await authenticatedPage.route(
      new RegExp(
        `api\\.genfeed\\.ai/.*/(posts|articles|newsletters)/${missingId}`,
      ),
      async (route) => {
        if (route.request().method() !== 'GET') {
          await route.continue();
          return;
        }
        await route.fulfill({
          body: JSON.stringify({
            errors: [{ status: '404', title: 'Not found' }],
          }),
          contentType: 'application/json',
          status: 404,
        });
      },
    );
  });

  test('should show the not found state in the page body, with no header strip', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(missingId);

    const unavailable = authenticatedPage.getByTestId(
      'post-detail-unavailable',
    );
    await expect(unavailable).toBeVisible({ timeout: 15000 });
    await expect(
      unavailable.getByRole('heading', { name: 'Content not found' }),
    ).toBeVisible();
    await expect(
      unavailable.getByRole('link', { name: 'Back to posts' }),
    ).toBeVisible();
    // The editor header strip used to repeat the title as a page heading.
    await expect(
      authenticatedPage.getByRole('heading', {
        level: 1,
        name: 'Content not found',
      }),
    ).toHaveCount(0);
  });
});

test.describe('Post Detail — Unauthenticated Access', () => {
  test('should redirect post detail page to login', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(`/publishing/posts/${testPosts[0].id}`, {
      timeout: 30000,
      waitUntil: 'domcontentloaded',
    });

    await expect(unauthenticatedPage).toHaveURL(/login|sign-in/, {
      timeout: 10000,
    });
  });
});
