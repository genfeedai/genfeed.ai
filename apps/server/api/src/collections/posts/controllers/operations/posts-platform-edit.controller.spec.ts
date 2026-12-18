import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PostsPlatformEditController } from '@api/collections/posts/controllers/operations/posts-platform-edit.controller';
import type {
  PostEditParams,
  PostPlatformEditService,
} from '@api/collections/posts/services/post-platform-edit.service';
import type { PostPlatformEditResult } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';

const user = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as unknown as User;

const edited: PostPlatformEditResult = {
  description: 'Updated copy',
  draftUrl: null,
  editedOnPlatform: true,
  label: null,
  platform: 'linkedin',
  postId: 'post-1',
  publishedUrl: 'https://www.linkedin.com/feed/update/urn:li:ugcPost:12345',
};

function controllerFor(result: PostPlatformEditResult) {
  const received: PostEditParams[] = [];
  const service = {
    editPost: async (params: PostEditParams) => {
      received.push(params);
      return result;
    },
  } as unknown as PostPlatformEditService;
  return { controller: new PostsPlatformEditController(service), received };
}

describe('PostsPlatformEditController', () => {
  it('forwards brandId, copy changes and localOnly scoped to the caller organization', async () => {
    const { controller, received } = controllerFor({
      ...edited,
      editedOnPlatform: false,
      platform: 'twitter',
    });

    const result = await controller.editPostOnPlatform(user, 'post-1', {
      brandId: 'brand-1',
      description: 'Updated tweet',
      label: 'Updated title',
      localOnly: true,
    });

    expect(result.editedOnPlatform).toBe(false);
    expect(received).toEqual([
      {
        brandId: 'brand-1',
        description: 'Updated tweet',
        label: 'Updated title',
        localOnly: true,
        organizationId: 'org-1',
        postId: 'post-1',
      },
    ]);
  });

  it('defaults localOnly to false when omitted', async () => {
    const { controller, received } = controllerFor(edited);

    await controller.editPostOnPlatform(user, 'post-1', {
      description: 'Updated copy',
    });

    expect(received[0].localOnly).toBe(false);
  });
});
