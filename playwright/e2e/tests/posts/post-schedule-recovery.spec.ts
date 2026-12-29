import { PostStatus, TargetExecutionState } from '@genfeedai/contracts';
import {
  generateMockPost,
  mockActiveSubscription,
  mockPostDetail,
  mockPostPublishing,
  mockPostsList,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { PostsPage } from '../../pages/posts.page';

for (const state of [
  'convertible',
  'ready',
  'stopped',
  'phone',
  'held',
] as const) {
  test(`stopped post recovery with mocked delivery and pricing (${state})`, async ({
    authenticatedPage: page,
  }, testInfo) => {
    const stopped = state === 'stopped';
    const held = state === 'held';
    const isCopyReady = state === 'ready' || held;
    if (state === 'phone')
      await page.setViewportSize({ width: 390, height: 844 });
    const reason = held
      ? 'This post is held: it breaks the brand Policy.'
      : stopped
        ? 'The video is too long for this channel.'
        : 'The video was too large for this channel.';
    const post = generateMockPost({
      id: 'release-video',
      category: 'video',
      label: 'Behind the scenes',
      description: 'A first look at the new studio.',
      credentialId: 'channel-x',
      platform: 'twitter',
      scheduledDate: stopped ? '2099-12-28T14:00:00Z' : '2025-12-18T17:26:00Z',
      status: PostStatus.DRAFT,
      targetExecutionState: held
        ? TargetExecutionState.FAILED
        : TargetExecutionState.PAUSED,
      policyViolations: held
        ? [
            {
              detail:
                'Video is always reviewed by a member before it publishes.',
              rule: 'video_always_reviewed',
            },
          ]
        : [],
      targetError: {
        code: held ? 'publish_validation_failed' : 'schedule_approval_refused',
        message: reason,
        isRetryable: false,
      },
      ingredients: [{ category: 'VIDEO', id: 'video-1' }],
    });
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockPostsList(page, [post]);
    await mockPostDetail(page, post);
    await mockPostPublishing(page, { post });
    await page.route('**/posts/*/recovery-quote*', (route) =>
      route.fulfill({ json: { credits: 2, version: '2026-01-03T10:00:00Z' } }),
    );
    await page.route('**/credentials/*/video-conversion/*', (route) =>
      route.fulfill({
        json: {
          assetId: 'video-1',
          isAvailable: true,
          isConvertible: !stopped,
          conversion: isCopyReady ? { state: 'ready', copyId: 'copy-1' } : null,
          diagnostics: [
            {
              property: stopped ? 'duration' : 'height',
              severity: 'error',
              message: reason,
            },
          ],
        },
      }),
    );
    await new PostsPage(page).gotoPostDetail(String(post.id));
    const alert = page.getByRole('alert').filter({ hasText: reason });
    await expect(alert).toContainText(
      stopped ? 'This post won’t go out on X' : 'This post did not go out on X',
      { timeout: 15000 },
    );
    await expect(
      alert.getByRole('button', { name: /Write a new version.*2 credits/ }),
    ).toBeEnabled();
    await expect(
      alert.getByRole('button', { name: 'Delete post' }),
    ).toBeEnabled();
    if (stopped) {
      await expect(
        alert.getByRole('button', { name: /post now/i }),
      ).toHaveCount(0);
    } else {
      await expect(
        alert.getByRole('button', {
          name: isCopyReady ? 'Post now' : 'Convert and post now',
          exact: true,
        }),
      ).toBeEnabled();
    }
    if (held) {
      await expect(alert).toContainText('Video is always reviewed by a member');
      await expect(alert).toContainText('pick a new time and press Schedule');
      await expect(alert.getByRole('button').first()).toHaveText('Post now');
    }
    const bounds = await alert.boundingBox();
    expect(bounds).toBeTruthy();
    for (const button of await alert.getByRole('button').all()) {
      const box = await button.boundingBox();
      expect(box).toBeTruthy();
      if (box && bounds)
        expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
    }
    const path = testInfo.outputPath(`recovery-${state}.png`);
    await alert.screenshot({ path });
    await testInfo.attach(`recovery-${state}`, {
      path,
      contentType: 'image/png',
    });
    if (state === 'ready' || state === 'phone') {
      const requests: unknown[] = [];
      page.on('request', (request) => {
        if (
          request.method() === 'PATCH' &&
          request.url().includes('/targets/release-video')
        )
          requests.push(request.postDataJSON());
      });
      const scheduled = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().includes('/targets/release-video'),
      );
      await alert
        .getByRole('button', {
          name: state === 'ready' ? 'Post now' : 'Convert and post now',
          exact: true,
        })
        .dblclick();
      expect((await scheduled).ok()).toBe(true);
      await expect(
        alert.getByRole('button', { name: /post now/i }),
      ).toBeEnabled();
      expect(requests).toEqual([
        {
          action: 'publish-now',
          recoveryFrom: {
            state: TargetExecutionState.PAUSED,
            scheduledDate: new Date(String(post.scheduledDate)).toISOString(),
          },
        },
      ]);
    }
    if (state === 'convertible') {
      const requests: unknown[] = [];
      const draft = {
        data: {
          type: 'post',
          id: 'review-draft',
          attributes: {
            ...post,
            id: 'review-draft',
            status: PostStatus.DRAFT,
            targetExecutionState: TargetExecutionState.DRAFT,
            scheduledDate: null,
            targetError: null,
          },
        },
      };
      await page.route('**/posts/review-draft*', (route) =>
        route.fulfill({ json: draft }),
      );
      await page.route('**/posts/*/recovery-drafts*', async (route) => {
        requests.push(route.request().postDataJSON());
        await route.fulfill({ json: draft });
      });
      await alert
        .getByRole('button', { name: /Write a new version.*2 credits/ })
        .dblclick();
      await expect(page).toHaveURL(/\/review-draft(?:[?#].*)?$/);
      expect(requests).toEqual([
        { credits: 2, version: '2026-01-03T10:00:00Z' },
      ]);
    }
  });
}
