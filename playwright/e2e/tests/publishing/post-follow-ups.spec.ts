import { PostStatus } from '@genfeedai/contracts';
import {
  generateMockPost,
  mockActiveSubscription,
  mockCalendarPosts,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { CalendarPage } from '../../pages/calendar.page';

test('release drawer approves only the reviewed follow-up and can cancel it', async ({
  authenticatedPage: page,
}) => {
  const calendar = new CalendarPage(page);
  const sourcePostId = 'follow-up-source';
  const reviewFingerprint = 'reviewed-quote-01';
  const writes: unknown[] = [];
  let status = 'awaiting_approval';
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockCalendarPosts(page, [
    generateMockPost({
      id: sourcePostId,
      platform: 'twitter',
      scheduledDate: new Date().toISOString(),
      status: PostStatus.SCHEDULED,
    }),
  ]);
  await page.route('**/credentials/brand/*/account-health**', (route) =>
    route.fulfill({
      json: [
        {
          credentialId: 'cred-x',
          platform: 'twitter',
          handle: '@studio',
          label: 'Studio',
        },
      ],
    }),
  );
  await page.route('**/post-follow-ups**', async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      writes.push([
        new URL(request.url()).pathname.split('/').slice(-2),
        request.postDataJSON(),
      ]);
      status = 'scheduled';
    }
    if (request.method() === 'DELETE') {
      writes.push(new URL(request.url()).pathname.split('/').pop());
      status = 'cancelled';
    }
    const row = {
      type: 'post-follow-up',
      id: 'follow-1',
      attributes: {
        action: 'quote',
        commentary: 'Another look at the launch',
        delayMinutes: 30,
        destinationCredentialId: 'cred-x',
        missedTimePolicy: 'hold',
        reviewFingerprint,
        sourcePostId,
        status,
        support: 'unverified',
        supportReason: 'X may refuse quotes.',
        receipt: {},
      },
    };
    await route.fulfill({
      json: { data: request.method() === 'GET' ? [row] : row },
    });
  });
  await calendar.gotoPost(sourcePostId);
  await calendar.openPostDetails();
  const panel = calendar.postModal.getByTestId('release-post-follow-ups');
  await expect(panel.getByText('Another look at the launch')).toBeVisible();
  await expect(
    panel.getByText('Account that posts it @studio twitter', { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText('Due 30 minutes after this post goes live'),
  ).toBeVisible();
  await expect(
    panel.getByText('If the time is missed Hold it for me', { exact: true }),
  ).toBeVisible();
  await expect(panel.getByText('Not confirmed for this account')).toBeVisible();
  expect(writes).toEqual([]);
  await panel.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(panel.getByText('Scheduled', { exact: true })).toBeVisible();
  expect(writes).toEqual([[['follow-1', 'approve'], { reviewFingerprint }]]);
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(panel.getByText('Cancelled', { exact: true })).toBeVisible();
  expect(writes.at(-1)).toBe('follow-1');
});
