import { PostStatus, TargetExecutionState } from '@genfeedai/contracts';
import type { Page } from '@playwright/test';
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

  // An Instagram post needs media to be scheduled, so the post that resumes
  // carries a linked image, as the real channel contract requires.
  const heldPost = generateMockPost({
    description: 'Real-motion Reel, no speech.',
    id: 'post-held-001',
    ingredients: [
      {
        category: 'IMAGE',
        id: 'ingredient-held-001',
        ingredientUrl: 'https://cdn.genfeed.ai/ingredients/images/held.png',
      },
    ],
    label: 'Held Reel',
    platform: 'instagram',
    policyViolations: [violation],
    status: PostStatus.DRAFT,
    targetExecutionState: TargetExecutionState.PAUSED,
  });
  // The same post with no media: the channel contract refuses it, so the
  // target stays paused when the member approves it.
  const mediaLessPost = generateMockPost({
    ...heldPost,
    id: 'post-held-002',
    ingredients: [],
    label: 'Held Reel without media',
  });

  async function mockHeldPost(
    page: Page,
    post: Record<string, unknown>,
  ): Promise<void> {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockPostsList(page, [post]);
    await mockPostDetail(page, post);
    // Stateful on top of the generic mocks: resuming the release moves the
    // paused target to scheduled and the post refetch reflects it.
    await mockPostPublishing(page, { post });
  }

  test('shows why it was held and approves it from the page', async ({
    authenticatedPage,
  }) => {
    await mockHeldPost(authenticatedPage, heldPost);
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

    // Only the displayed post is approved: its siblings are never named.
    expect(resume.postDataJSON()).toEqual({
      action: 'resume',
      targetId: heldPost.id,
    });
    await expect(authenticatedPage.getByText('Post approved')).toBeVisible();
    // The post is scheduled again, so nothing is held any more.
    await expect(row).toHaveCount(0);
  });

  test('offers approval for an edited X post without a policy violation', async ({
    authenticatedPage,
  }) => {
    const message =
      'Scheduling paused. Approve your changes to resume this post.';
    const post = generateMockPost({
      id: 'post-edited-x',
      description: 'Edited X post',
      platform: 'twitter',
      policyViolations: [],
      scheduledDate: '2099-01-01T10:00:00Z',
      status: PostStatus.SCHEDULED,
      targetExecutionState: TargetExecutionState.PAUSED,
      targetError: {
        code: 'publish_reapproval_required',
        isRetryable: false,
        message,
      },
    });
    await mockHeldPost(authenticatedPage, post);
    await new PostsPage(authenticatedPage).gotoPostDetail(String(post.id));
    const row = authenticatedPage.getByTestId('post-needs-you-row-held');
    await expect(row.getByText(message)).toBeVisible({ timeout: 15000 });
    await row.getByRole('button', { name: 'Approve and schedule' }).click();
    await expect(authenticatedPage.getByText('Post approved')).toBeVisible();
    await expect(row).toHaveCount(0);
  });

  test('says why the post is still held when the channel refuses it', async ({
    authenticatedPage,
  }) => {
    await mockHeldPost(authenticatedPage, mediaLessPost);
    const postsPage = new PostsPage(authenticatedPage);

    await postsPage.gotoPostDetail(String(mediaLessPost.id));

    const row = authenticatedPage.getByTestId('post-needs-you-row-held');
    await expect(row).toBeVisible({ timeout: 15000 });
    await row.getByRole('button', { name: 'Approve and schedule' }).click();

    await expect(
      authenticatedPage.getByText(
        'Instagram needs at least one image or video.',
      ),
    ).toBeVisible();
    await expect(authenticatedPage.getByText('Post approved')).toHaveCount(0);
    // Still paused, so it is still waiting on the member.
    await expect(row).toBeVisible();
  });
});
