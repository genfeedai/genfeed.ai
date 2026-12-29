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
import { openSidePanelTab } from '../../utils/side-panel';

test('a refused scheduled post links to the post from the notification inbox', async ({
  authenticatedPage: page,
}, testInfo) => {
  const postPath = '/test-org/brand-1/publishing/posts/release-video';
  await page.route('**/v1/users/me/notification-inbox**', async (route) => {
    const count = new URL(route.request().url()).pathname.endsWith(
      'unread-count',
    );
    await route.fulfill({
      json: count
        ? {
            data: {
              type: 'notification-inbox-count',
              id: 'count',
              attributes: { unreadCount: 1 },
            },
          }
        : {
            data: [
              {
                type: 'notification-inbox',
                id: 'blocked-post',
                attributes: {
                  topic: 'publishing.status',
                  occurredAt: new Date().toISOString(),
                  readAt: null,
                  outcome: 'failed',
                  severity: 'error',
                  sourceHref: postPath,
                  sourceLabel: null,
                  failure: {
                    title: 'This post won’t go out on X',
                    summary:
                      'Scheduled for 28 December at 14:00 UTC. The video is too long for this channel.',
                    recovery: null,
                  },
                },
              },
            ],
            links: { cursor: { nextCursor: null, hasMore: false } },
          },
    });
  });
  await page.reload();
  await openSidePanelTab(page, 'Notifications');
  const inbox = page.getByRole('region', {
    exact: true,
    name: 'Notifications',
  });
  const notice = inbox.getByRole('link', {
    name: /This post won’t go out on X/,
  });
  await expect(notice).toContainText('The video is too long for this channel.');
  await expect(notice).toHaveAttribute('href', postPath);
  const path = testInfo.outputPath('recovery-notification.png');
  await notice.screenshot({ path });
  await testInfo.attach('recovery-notification', {
    path,
    contentType: 'image/png',
  });
});

for (const state of ['processing', 'ready'] as const) {
  test(`scheduled video shows its automatic copy (${state})`, async ({
    authenticatedPage: page,
  }, testInfo) => {
    const post = generateMockPost({
      id: 'release-copy',
      category: 'video',
      label: 'Behind the scenes',
      description: 'A first look at the new studio.',
      credentialId: 'channel-x',
      platform: 'twitter',
      scheduledDate: '2099-12-28T14:00:00Z',
      status: PostStatus.SCHEDULED,
      targetExecutionState: TargetExecutionState.SCHEDULED,
      isConvertingVideo: state === 'processing',
      ingredients: [{ id: 'copy-1', category: 'VIDEO' }],
    });
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockPostsList(page, [post]);
    await mockPostDetail(page, post);
    await mockPostPublishing(page, { post });
    await page.route('**/credentials/*/video-conversion/*', (route) =>
      route.fulfill({
        json: {
          assetId: 'video-1',
          conversion: { state, copyId: 'copy-1' },
          diagnostics: [],
          isAvailable: true,
          isConvertible: true,
        },
      }),
    );
    await new PostsPage(page).gotoPostDetail(String(post.id));
    const alert = page.getByRole('status').filter({
      hasText:
        state === 'ready'
          ? 'This post uses a converted copy for X'
          : 'Converting the video for X',
    });
    await expect(alert).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByRole('button', { name: /Write a new version/ }),
    ).toHaveCount(0);
    const path = testInfo.outputPath(`conversion-${state}.png`);
    await alert.screenshot({ path });
    await testInfo.attach(`conversion-${state}`, {
      path,
      contentType: 'image/png',
    });
  });
}

test('a stopped post explains the refusal on a phone', async ({
  authenticatedPage: page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const reason = 'The video is too long for this channel.';
  const post = generateMockPost({
    id: 'release-video',
    category: 'video',
    label: 'Behind the scenes',
    description: 'A first look at the new studio.',
    credentialId: 'channel-x',
    platform: 'twitter',
    scheduledDate: '2099-12-28T14:00:00Z',
    status: PostStatus.DRAFT,
    targetExecutionState: TargetExecutionState.PAUSED,
    targetError: {
      code: 'schedule_approval_refused',
      message: reason,
      isRetryable: false,
    },
    ingredients: [{ id: 'video-1', category: 'VIDEO' }],
  });
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockPostsList(page, [post]);
  await mockPostDetail(page, post);
  await mockPostPublishing(page, { post });
  await new PostsPage(page).gotoPostDetail(String(post.id));
  const alert = page.getByRole('alert').filter({ hasText: reason });
  await expect(alert).toBeVisible({ timeout: 15000 });
  await expect(
    alert.getByRole('button', { name: 'Retry publish' }),
  ).toHaveCount(0);
  const path = testInfo.outputPath('stopped-phone.png');
  await alert.screenshot({ path });
  await testInfo.attach('stopped-phone', { path, contentType: 'image/png' });
});
