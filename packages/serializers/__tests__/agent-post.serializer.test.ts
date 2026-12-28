import {
  ingredientResponseIds,
  projectMediaResponse,
} from '../src/helpers/media-delivery-projection.helper';
import { serializeAgentPost } from '../src/server/threads/agent-post.serializer';

const post = {
  id: 'post-1',
  organizationId: 'org-1',
  brandId: 'brand-1',
  credentialId: 'account-1',
  platform: 'twitter',
  description: 'Hello',
  credential: {
    id: 'account-1',
    organizationId: 'org-1',
    brandId: 'brand-1',
    platform: 'TWITTER',
    isDeleted: false,
    externalName: 'Genfeed',
    externalHandle: 'genfeed',
    externalAvatar: 'https://pbs.twimg.com/profile.png',
    accessToken: 'secret',
  },
  ingredients: [
    {
      id: 'image-1',
      category: 'IMAGE',
      organizationId: 'org-1',
      isDeleted: false,
      cdnUrl: 'https://cdn.genfeed.ai/image.png',
      s3Key: 'private-key',
    },
  ],
};

describe('agent post preview projection', () => {
  it('keeps the target account and grant-recognizable media identity without secrets', () => {
    const result = serializeAgentPost(post);
    expect(result.author).toEqual({
      name: 'Genfeed',
      handle: 'genfeed',
      avatarUrl: 'https://pbs.twimg.com/profile.png',
    });
    expect(result.media).toEqual([
      {
        assetId: 'image-1',
        ingredientId: 'image-1',
        kind: 'image',
        order: 0,
        url: 'https://cdn.genfeed.ai/image.png',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(result)).not.toContain('private-key');
    expect(ingredientResponseIds(result)).toEqual(['image-1']);
    const authorized = projectMediaResponse(
      result,
      [
        {
          ingredientId: 'image-1',
          grant: {
            id: 'image-1',
            purpose: 'preview',
            state: 'READY',
            expiresAt: null,
            url: 'https://cdn.genfeed.ai/granted.png',
          },
        },
      ],
      false,
    );
    expect(JSON.stringify(authorized)).toContain('granted.png');
    expect(JSON.stringify(authorized)).not.toContain('image.png');
    expect(
      JSON.stringify(projectMediaResponse(result, [], false)),
    ).not.toContain('image.png');
  });
  it.each([
    { organizationId: 'other-org' },
    { brandId: 'other-brand' },
    { id: 'another-account' },
    { platform: 'LINKEDIN' },
    { isDeleted: true },
  ])('omits unrelated or deleted account identity %s', (change) => {
    expect(
      serializeAgentPost({
        ...post,
        credential: { ...post.credential, ...change },
      }).author,
    ).toBeUndefined();
  });
  it('retains IDs for authorized delivery when protected reads carry no raw URL', () => {
    const result = serializeAgentPost({
      ...post,
      ingredients: [{ ...post.ingredients[0], cdnUrl: null }],
    });
    expect(result.media).toEqual([
      {
        assetId: 'image-1',
        ingredientId: 'image-1',
        kind: 'image',
        order: 0,
        url: null,
      },
    ]);
  });
  it('keeps media that was deleted from the Library after the post used it', () => {
    const result = serializeAgentPost({
      ...post,
      ingredients: [{ ...post.ingredients[0], isDeleted: true }],
    });
    expect(result.media).toEqual([
      expect.objectContaining({ assetId: 'image-1' }),
    ]);
  });
  it('omits cross-organization attachments and unsafe avatar URLs', () => {
    const result = serializeAgentPost({
      ...post,
      credential: { ...post.credential, externalAvatar: 'javascript:alert(1)' },
      ingredients: [{ ...post.ingredients[0], organizationId: 'other' }],
    });
    expect(result.media).toEqual([]);
    expect(result.author).toEqual(expect.objectContaining({ avatarUrl: null }));
  });
  it('carries the brand, the release id and the timezone so a row can be acted on', () => {
    const result = serializeAgentPost({
      ...post,
      groupId: 'release-1',
      timezone: 'Europe/Malta',
    });
    expect(result).toMatchObject({
      brandId: 'brand-1',
      releaseId: 'release-1',
      timezone: 'Europe/Malta',
    });
    expect(serializeAgentPost(post).releaseId).toBeNull();
  });
  it('exposes the public refusal reason on a paused target without provider details', () => {
    const error = {
      code: 'schedule_approval_refused',
      message: 'Member approval needed.',
    };
    const paused = { ...post, targetExecutionState: 'paused' };
    expect(
      serializeAgentPost({
        ...paused,
        targetError: { ...error, providerDetail: { token: 'hidden' } },
      }).error,
    ).toEqual(error);
    expect(
      serializeAgentPost({
        ...paused,
        targetError: { code: 'unrelated', message: 'Old message' },
      }).error,
    ).toBeUndefined();
  });

  it('explains a failed post with its code and message, and nothing else from the error', () => {
    const failed = serializeAgentPost({
      ...post,
      targetError: {
        code: 'rate_limited',
        isRetryable: true,
        message: 'X rate limit reached',
        providerPayload: { token: 'secret-token' },
      },
      targetExecutionState: 'failed',
    });
    expect(failed.error).toEqual({
      code: 'rate_limited',
      message: 'X rate limit reached',
    });
    expect(JSON.stringify(failed)).not.toContain('secret-token');
    expect(
      serializeAgentPost({
        ...post,
        targetError: { message: 'old error' },
        targetExecutionState: 'scheduled',
      }).error,
    ).toBeUndefined();
  });

  it('carries the public link of a live post, and only a web link', () => {
    const live = 'https://x.com/genfeed/status/1';
    expect(serializeAgentPost({ ...post, url: live }).publishedUrl).toBe(live);
    expect(serializeAgentPost(post).publishedUrl).toBeNull();
    expect(
      serializeAgentPost({ ...post, url: 'javascript:alert(1)' }).publishedUrl,
    ).toBeNull();
  });

  it('says a TikTok Inbox receipt is not a live post', () => {
    const inbox = serializeAgentPost({
      id: 'post-2',
      platform: 'tiktok',
      externalId: 'v_inbox_url~receipt',
      targetExecutionState: 'published',
      status: 'public',
      publishedAt: null,
      url: null,
    });

    expect(inbox.isProviderDraft).toBe(true);
    expect(inbox.publishedUrl).toBeNull();
    expect(inbox.stateLabel).toBe('Delivered to TikTok Inbox');
    expect(inbox.targets).toEqual([
      expect.objectContaining({ isProviderDraft: true, state: 'draft' }),
    ]);
  });

  it('reports a DEV draft delivery as a draft and keeps its link as a draft link', () => {
    const draftUrl = 'https://dev.to/brand/a-title-temp-slug-123';
    const delivered = {
      externalId: '4100001',
      id: 'post-4',
      platform: 'devto',
      publishedAt: null,
      status: 'draft',
      targetExecutionState: 'published',
      url: draftUrl,
    };
    const draft = serializeAgentPost(delivered);

    expect(draft).toMatchObject({
      draftUrl,
      isProviderDraft: true,
      publishedUrl: null,
      state: 'draft',
      stateLabel: 'Draft on Dev.to, not published',
    });
    expect(draft.targets).toEqual([
      expect.objectContaining({ isProviderDraft: true, state: 'draft' }),
    ]);

    const url = 'https://dev.to/brand/a-title';
    const live = serializeAgentPost({
      ...delivered,
      publishedAt: '2026-12-05T09:35:00.000Z',
      url,
    });
    expect(live).toMatchObject({ publishedUrl: url, state: 'published' });
    expect(live).not.toHaveProperty('isProviderDraft');
    expect(live).not.toHaveProperty('draftUrl');
  });

  it('leaves a live TikTok post unflagged', () => {
    const live = serializeAgentPost({
      id: 'post-3',
      platform: 'tiktok',
      externalId: '7300000000000000000',
      targetExecutionState: 'published',
      publishedAt: '2026-11-20T10:00:00.000Z',
      url: 'https://www.tiktok.com/@brand/video/7300000000000000000',
    });

    expect(live).not.toHaveProperty('isProviderDraft');
    expect(live).not.toHaveProperty('stateLabel');
  });
});
