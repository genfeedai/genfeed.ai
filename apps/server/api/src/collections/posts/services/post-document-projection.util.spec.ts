import {
  normalizePostDocument,
  projectPostState,
} from '@api/collections/posts/services/post-document-projection.util';
import {
  PostStatus,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';

const capturedPost = {
  id: 'captured-post',
  source: 'extension',
  targetSettings: { extensionCapture: { version: 1 } },
  targetExecutionState: TargetExecutionState.PUBLISHED,
  status: PostStatus.DRAFT,
};

describe('normalizePostDocument', () => {
  it('uses the same status on narrow reads and full captures with unknown visibility', () => {
    const fields = {
      externalId: 'published-post',
      publicationDate: new Date(),
      publishedAt: null,
      targetExecutionState: TargetExecutionState.PUBLISHED,
      visibility: null,
    };
    const full = normalizePostDocument({ ...capturedPost, ...fields });
    expect(full.visibility).toBeNull();
    expect(projectPostState(fields).status).toBe(full.status);
  });

  it.each([
    {
      visibility: 'public',
      expected: PostVisibility.PUBLIC,
      status: PostStatus.PUBLIC,
    },
    {
      visibility: 'private',
      expected: PostVisibility.PRIVATE,
      status: PostStatus.PRIVATE,
    },
    {
      visibility: 'unlisted',
      expected: PostVisibility.UNLISTED,
      status: PostStatus.UNLISTED,
    },
    { visibility: 'unknown', expected: null, status: PostStatus.PUBLIC },
    { visibility: null, expected: null, status: PostStatus.PUBLIC },
  ])(
    'projects captured audience $visibility',
    ({ visibility, expected, status }) => {
      const post = { ...capturedPost, visibility };
      expect(normalizePostDocument(post)).toEqual({
        ...post,
        visibility: expected,
        status,
      });
      expect(post.status).toBe(PostStatus.DRAFT);
    },
  );

  it('defaults ordinary missing visibility to public', () => {
    const post = { ...capturedPost, source: 'api', targetSettings: {} };
    expect(normalizePostDocument(post)).toEqual({
      ...post,
      visibility: PostVisibility.PUBLIC,
      status: PostStatus.PUBLIC,
    });
  });

  it('reads a post delivered only as a provider draft as a draft, and a live one as public', () => {
    const devDraft = {
      externalId: '4821',
      id: 'dev-post',
      platform: 'devto',
      publicationDate: null,
      publishedAt: null,
      targetExecutionState: TargetExecutionState.PUBLISHED,
      targetSettings: { saveAsDraft: true },
      url: 'https://dev.to/brand/a-title-temp-slug-123',
      visibility: PostVisibility.PUBLIC,
    };

    expect(normalizePostDocument(devDraft)).toMatchObject({
      status: PostStatus.DRAFT,
      targetExecutionState: TargetExecutionState.PUBLISHED,
      url: devDraft.url,
    });
    expect(
      normalizePostDocument({
        ...devDraft,
        publishedAt: new Date('2026-12-05T09:35:00.000Z'),
        url: 'https://dev.to/brand/a-title-1abc',
      }),
    ).toMatchObject({ status: PostStatus.PUBLIC });
  });

  it('projects an invalid execution state to draft and retains the audience', () => {
    const post = {
      ...capturedPost,
      targetExecutionState: 'invalid',
      visibility: PostVisibility.PRIVATE,
    };
    expect(normalizePostDocument(post)).toEqual({
      ...post,
      targetExecutionState: TargetExecutionState.DRAFT,
      status: PostStatus.DRAFT,
    });
  });
});
