vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeSingle: vi.fn((_request, serializer, data) => ({
    data,
    serializer,
  })),
}));

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PostsRetryController } from '@api/collections/posts/controllers/operations/posts-retry.controller';
import { PostRetryService } from '@api/collections/posts/services/post-retry.service';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import type { CacheService } from '@api/services/cache/cache.service';
import { ApiKeyScope, TargetExecutionState } from '@genfeedai/contracts';
import { PostSerializer } from '@genfeedai/serializers';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { Request } from 'express';

type Row = Record<string, unknown>;

/** Prisma `where` over scalars, `in`, the parent relation and a JSON path. */
function matches(row: Row, where: Row, posts: readonly Row[]): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (condition === null || typeof condition !== 'object') {
      return (row[key] ?? null) === condition;
    }
    const filter = condition as Row;
    if ('is' in filter) {
      const parent = posts.find((post) => post.id === row.parentId);
      return parent !== undefined && matches(parent, filter.is as Row, posts);
    }
    if ('in' in filter) {
      return (filter.in as unknown[]).includes(row[key]);
    }
    const value = (filter.path as string[]).reduce<unknown>(
      (current, segment) => (current as Row | undefined)?.[segment],
      row[key],
    );
    return value === filter.equals;
  });
}

const organizationId = testId('org');
const postId = testId('post');

/**
 * The real retry service over an in-memory posts table: a failed parent and
 * three failed thread replies. One failed only because its parent did, one on
 * its own, and one was marked with its parent although the provider has it.
 */
function buildController() {
  const posts: Row[] = [
    {
      id: postId,
      isDeleted: false,
      organizationId,
      retryCount: 3,
      userId: testId('author'),
      targetExecutionState: TargetExecutionState.FAILED,
    },
    {
      id: 'reply-parent-failed',
      isDeleted: false,
      organizationId,
      parentId: postId,
      targetError: { code: 'parent_failed' },
      targetExecutionState: TargetExecutionState.FAILED,
    },
    {
      id: 'reply-own-failure',
      isDeleted: false,
      organizationId,
      parentId: postId,
      targetError: { code: 'media_rejected' },
      targetExecutionState: TargetExecutionState.FAILED,
    },
    {
      externalId: 'provider-reply-1',
      id: 'reply-already-sent',
      isDeleted: false,
      organizationId,
      parentId: postId,
      targetError: { code: 'parent_failed' },
      targetExecutionState: TargetExecutionState.FAILED,
    },
  ];
  let approvalActor: string | undefined;
  const postsService = {
    findOne: async (where: Row) =>
      posts.find((row) => matches(row, where, posts)) ?? null,
    patch: async (
      id: string,
      data: Row,
      _populate: unknown,
      _scope: unknown,
      actorUserId?: string,
    ) => {
      approvalActor = actorUserId;
      return Object.assign(posts.find((row) => row.id === id) ?? {}, data);
    },
    prisma: {
      post: {
        updateMany: async ({ data, where }: { data: Row; where: Row }) => {
          const hit = posts.filter((row) => matches(row, where, posts));
          for (const row of hit) Object.assign(row, data);
          return { count: hit.length };
        },
      },
    },
  };
  const silent = () => undefined;
  const controller = new PostsRetryController(
    createMockLogger({
      debug: silent,
      error: silent,
      log: silent,
      warn: silent,
    }),
    new PostRetryService(
      postsService as unknown as PostsService,
      {
        acquireOwnedClaim: async () => 'unavailable',
        releaseOwnedClaim: async () => false,
      } as unknown as CacheService,
    ),
  );
  const state = (id: string) =>
    posts.find((row) => row.id === id)?.targetExecutionState;
  return { controller, posts, state, approvalActor: () => approvalActor };
}

describe('PostsRetryController', () => {
  const request = {
    originalUrl: `/api/posts/${postId}/retry`,
    query: {},
  } as Request;
  const user = { id: testId('user'), organizationId } as User;

  it.each([testId('author'), testId('teammate')])(
    'attributes a retry to %s without changing authorship',
    async (userId) => {
      const { controller, posts, approvalActor } = buildController();
      await controller.retryPost(request, postId, { ...user, userId });
      expect(approvalActor()).toBe(userId);
      expect(posts[0].userId).toBe(testId('author'));
    },
  );

  it('reschedules a failed post with its parent-failed replies and serializes it', async () => {
    const { controller, state } = buildController();

    await expect(controller.retryPost(request, postId, user)).resolves.toEqual({
      data: expect.objectContaining({
        id: postId,
        retryCount: 0,
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
      serializer: PostSerializer,
    });
    expect(state('reply-parent-failed')).toBe(TargetExecutionState.SCHEDULED);
    expect(state('reply-own-failure')).toBe(TargetExecutionState.FAILED);
  });

  it('never schedules a reply the provider already has', async () => {
    const { controller, state } = buildController();

    await controller.retryPost(request, postId, user);

    expect(state(postId)).toBe(TargetExecutionState.SCHEDULED);
    expect(state('reply-already-sent')).toBe(TargetExecutionState.FAILED);
  });

  it('rejects API-key retry without schedule scope before reads or writes', async () => {
    const { controller, state } = buildController();
    const apiKeyUser = { ...user, isApiKey: true, scopes: [] } as User;

    await expect(
      controller.retryPost(request, postId, apiKeyUser),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
        requiredScopes: [ApiKeyScope.POSTS_SCHEDULE],
      }),
    });
    expect(state(postId)).toBe(TargetExecutionState.FAILED);
  });

  it('allows API-key retry with the schedule scope', async () => {
    const { controller, state } = buildController();

    await controller.retryPost(request, postId, {
      ...user,
      isApiKey: true,
      scopes: [ApiKeyScope.POSTS_SCHEDULE],
    } as User);

    expect(state(postId)).toBe(TargetExecutionState.SCHEDULED);
  });

  it('does not retry a post of another organization', async () => {
    const { controller, state } = buildController();

    await expect(
      controller.retryPost(request, postId, {
        ...user,
        organizationId: testId('org', 2),
      } as User),
    ).rejects.toMatchObject({ status: 404 });
    expect(state(postId)).toBe(TargetExecutionState.FAILED);
  });
});
