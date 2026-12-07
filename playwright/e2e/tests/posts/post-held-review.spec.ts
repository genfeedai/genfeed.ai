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

/**
 * A publish hold pauses a release and records the rules it broke on the post
 * (#12453). The post page says why it was held and lets the member approve it:
 * a member's resume in the app is the review the hold waits for.
 *
 * All API calls are mocked.
 */
test.describe('Post detail: a post a publish hold paused', () => {
  const violation = {
    detail: 'Video is always reviewed by a member before it publishes.',
    rule: 'video_always_reviewed',
  };

  const heldPost = generateMockPost({
    description: 'Real-motion Reel, no speech.',
    id: 'post-held-001',
    label: 'Held Reel',
    platform: 'instagram',
    policyViolations: [violation],
    status: PostStatus.DRAFT,
    targetExecutionState: TargetExecutionState.PAUSED,
  });

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockPostsList(authenticatedPage, [heldPost]);
    await mockPostDetail(authenticatedPage, heldPost);
    // Stateful on top of the generic mocks: resuming the release moves the
    // paused target to scheduled and the post refetch reflects it.
    await mockPostPublishing(authenticatedPage, { post: heldPost });
  });

  test('shows why it was held and approves it from the page', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(String(heldPost.id));

    const row = authenticatedPage.getByTestId('post-needs-you-row-held');
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(
      row.getByText('Held for review before it can publish.'),
    ).toBeVisible();
    await expect(row.getByText(violation.detail)).toBeVisible();

    const [resume] = await Promise.all([
      authenticatedPage.waitForRequest(
        (request) =>
          request.method() === 'PATCH' &&
          /\/post-groups\/[^/]+$/.test(new URL(request.url()).pathname),
      ),
      row.getByRole('button', { name: 'Approve and schedule' }).click(),
    ]);

    expect(resume.postDataJSON()).toEqual({ action: 'resume' });
    await expect(authenticatedPage.getByText('Post approved')).toBeVisible();
    // The post is scheduled again, so nothing is held any more.
    await expect(row).toHaveCount(0);
  });
});
