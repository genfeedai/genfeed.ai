import type {
  AnswerLiveCheckInput,
  PostAnalyticsCollectionStateService,
} from '@api/analytics/services/post-analytics-collection-state.service';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PostsLiveCheckController } from '@api/collections/posts/controllers/operations/posts-live-check.controller';
import { describe, expect, it } from 'vitest';

const user = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as unknown as User;

function controllerFor(isRecorded: boolean) {
  const received: AnswerLiveCheckInput[] = [];
  const service = {
    answerLiveCheck: async (input: AnswerLiveCheckInput) => {
      received.push(input);
      return isRecorded;
    },
  } as unknown as PostAnalyticsCollectionStateService;
  return { controller: new PostsLiveCheckController(service), received };
}

describe('PostsLiveCheckController', () => {
  it("stores the answer inside the caller's workspace", async () => {
    const { controller, received } = controllerFor(true);

    await controller.answerLiveCheck(user, 'post-1', { isLive: false });

    expect(received).toEqual([
      {
        brandId: undefined,
        isLive: false,
        organizationId: 'org-1',
        postId: 'post-1',
      },
    ]);
  });

  it('refuses an answer for a post that is not waiting for one', async () => {
    const { controller } = controllerFor(false);

    await expect(
      controller.answerLiveCheck(user, 'post-1', { isLive: true }),
    ).rejects.toMatchObject({ status: 409 });
  });
});
