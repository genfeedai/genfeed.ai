import {
  ActivityKey,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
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

const SILENT = 'The video has a sound track, but nothing can be heard.';
const BANNED =
  'The text uses a word your brand does not allow: "game changer".';

test('what the free check found opens from the bell and shows on the post', async ({
  authenticatedPage: page,
}, testInfo) => {
  const capture = async (name: string) => {
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path });
    await testInfo.attach(name, { contentType: 'image/png', path });
  };
  await page.setViewportSize({ height: 900, width: 1440 });
  const post = generateMockPost({
    category: 'video',
    credentialId: 'channel-tiktok',
    description: 'Our new studio is a game changer. Come and have a look.',
    id: 'checked-post',
    ingredients: [{ category: 'VIDEO', id: 'video-1' }],
    label: 'Behind the scenes',
    platform: 'tiktok',
    qualityCheck: {
      attempts: 0,
      checkedAt: new Date().toISOString(),
      findings: [
        { code: 'silent', message: SILENT },
        { code: 'banned_words', message: BANNED },
      ],
      fingerprint: 'fingerprint',
      state: 'found',
      version: 1,
    },
    scheduledDate: '2099-12-28T14:00:00Z',
    status: PostStatus.SCHEDULED,
    targetExecutionState: TargetExecutionState.SCHEDULED,
  });
  const postPath = `/test-org/brand-1/publishing/posts/${post.id}`;
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockPostsList(page, [post]);
  await mockPostDetail(page, post);
  await mockPostPublishing(page, { post });
  await page.route('**/v1/users/me/notification-inbox**', async (route) => {
    const isCount = new URL(route.request().url()).pathname.endsWith(
      'unread-count',
    );
    await route.fulfill({
      json: isCount
        ? {
            data: {
              attributes: { unreadCount: 1 },
              id: 'count',
              type: 'notification-inbox-count',
            },
          }
        : {
            data: [
              {
                attributes: {
                  activity: {
                    brandId: 'brand-1',
                    createdAt: new Date().toISOString(),
                    entityId: post.id,
                    entityModel: 'Post',
                    id: 'activity-check',
                    key: ActivityKey.POST_CHECK_FOUND,
                    source: 'post',
                    value: `${SILENT} ${BANNED}`,
                  },
                  failure: null,
                  occurredAt: new Date().toISOString(),
                  outcome: 'failed',
                  readAt: null,
                  severity: 'warning',
                  sourceHref: postPath,
                  sourceLabel: null,
                  topic: 'publishing.status',
                },
                id: 'checked-post',
                type: 'notification-inbox',
              },
            ],
            links: { cursor: { hasMore: false, nextCursor: null } },
          },
    });
  });
  await page.reload();

  await openSidePanelTab(page, 'Notifications');
  const notice = page
    .getByRole('region', { exact: true, name: 'Notifications' })
    .getByRole('link', { name: /Check this post before it goes out/ });
  await expect(notice).toContainText(SILENT);
  await expect(notice).toHaveAttribute('href', postPath);
  await capture('post-check-notification');

  await new PostsPage(page).gotoPostDetail(String(post.id));
  const row = page.getByTestId('post-needs-you-row-quality-check');
  await expect(row).toContainText('Check this post before it goes out');
  await expect(row).toContainText(SILENT);
  await expect(row).toContainText(BANNED);
  await capture('post-check-finding');
});
