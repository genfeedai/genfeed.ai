import { PostStatus } from '@genfeedai/contracts';
import {
  generateMockPost,
  mockActiveSubscription,
  mockPostDetail,
  mockPostPublishing,
  mockPostsList,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { PostsPage } from '../../pages/posts.page';

/**
 * YouTube posts choose a playlist from the connected channel in the post
 * inspector. The playlist list and the release-group writes are mocked: no
 * request reaches YouTube.
 */
test.describe('Posts — YouTube playlist', () => {
  const postId = 'yt-playlist-001';
  const youtubePost = generateMockPost({
    brand: { id: 'brand-yt-1' },
    category: 'video',
    credentialId: 'credential-yt-1',
    id: postId,
    label: 'Verification upload',
    platform: 'youtube',
    status: PostStatus.DRAFT,
    targetSettings: { madeForKids: false, privacyStatus: 'unlisted' },
    visibility: 'unlisted',
  });

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockPostsList(authenticatedPage, [youtubePost]);
    await mockPostDetail(authenticatedPage, youtubePost);
    await mockPostPublishing(authenticatedPage, { post: youtubePost });
  });

  test('offers the channel playlists and saves the chosen one on the target', async ({
    authenticatedPage,
  }) => {
    const playlistRequests: string[] = [];
    await authenticatedPage.route(
      '**/services/youtube/playlists**',
      async (route) => {
        playlistRequests.push(route.request().url());
        await route.fulfill({
          body: JSON.stringify({
            data: [
              { id: 'PL-demos', itemCount: 6, title: 'Product demos' },
              { id: 'PL-verify', itemCount: 1, title: 'Google verification' },
            ],
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(postId);

    const settings = authenticatedPage.getByTestId('inspector-youtube');
    const playlist = settings.getByRole('combobox', {
      name: 'youtubePlaylist',
    });
    await expect(playlist).toBeEnabled({ timeout: 15000 });
    await expect(playlist).toHaveText(/No playlist/i);

    // The picker reads the playlists of this post's own channel.
    expect(playlistRequests).toHaveLength(1);
    const query = new URL(playlistRequests[0] as string).searchParams;
    expect(query.get('brandId')).toBe('brand-yt-1');
    expect(query.get('credentialId')).toBe('credential-yt-1');

    await playlist.click();
    await authenticatedPage
      .getByRole('option', { name: 'Google verification' })
      .click();

    const patchRequest = authenticatedPage.waitForRequest(
      (request) =>
        request.method() === 'PATCH' &&
        request.url().includes('/post-groups/') &&
        request.url().includes('/targets/'),
    );
    await settings
      .getByRole('button', { name: 'Save YouTube settings' })
      .click();

    const body = (await patchRequest).postDataJSON() as {
      settings?: Record<string, unknown>;
    };
    expect(body.settings?.playlistId).toBe('PL-verify');
    expect(body.settings?.privacyStatus).toBe('unlisted');
  });

  test('shows the real state and keeps the draft when YouTube refuses the list', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.route(
      '**/services/youtube/playlists**',
      async (route) => {
        await route.fulfill({
          body: JSON.stringify({
            errors: [
              {
                detail:
                  'YouTube did not allow reading this channel’s playlists.',
                title: 'Playlists unavailable',
              },
            ],
          }),
          contentType: 'application/json',
          status: 403,
        });
      },
    );

    const postsPage = new PostsPage(authenticatedPage);
    await postsPage.gotoPostDetail(postId);

    const settings = authenticatedPage.getByTestId('inspector-youtube');
    await expect(
      settings.getByText(/Could not load your YouTube playlists/),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      settings.getByRole('combobox', { name: 'youtubePlaylist' }),
    ).toBeDisabled();
    await expect(
      settings.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
    await expect(
      settings.getByRole('button', { name: 'Save YouTube settings' }),
    ).toBeEnabled();
  });
});
