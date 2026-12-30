import {
  IngredientCategory,
  IngredientStatus,
  Platform,
  PostCategory,
  PostVisibility,
  ReleaseAttachmentKind,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  ICredential,
  IIngredient,
  IPost,
} from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';

import { buildPostTargetPreview } from './post-detail-preview.helpers';

function makeIngredient(overrides: Partial<IIngredient> = {}): IIngredient {
  return {
    category: IngredientCategory.IMAGE,
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'ingredient-1',
    isDeleted: false,
    organization: 'org-1',
    status: IngredientStatus.GENERATED,
    updatedAt: '2026-01-01T00:00:00.000Z',
    user: 'user-1',
    ...overrides,
  } as IIngredient;
}

function makePost(overrides: Partial<IPost> = {}): IPost {
  return {
    category: PostCategory.POST,
    createdAt: '2026-01-01T00:00:00.000Z',
    description: '<p>Hello <strong>world</strong></p>',
    id: 'post-1',
    ingredients: [],
    isDeleted: false,
    label: 'My post',
    organization: 'org-1',
    platform: Platform.TWITTER,
    publicationDate: '2026-01-01T00:00:00.000Z',
    status: 'draft',
    targetExecutionState: TargetExecutionState.DRAFT,
    updatedAt: '2026-01-01T00:00:00.000Z',
    uploadedAt: '2026-01-01T00:00:00.000Z',
    user: 'user-1',
    ...overrides,
  } as IPost;
}

describe('buildPostTargetPreview', () => {
  it('hands an X Article to the preview with its formatting', () => {
    const body = '<h2>Heading</h2><p>Text</p>';
    const settings = { postFormat: 'article' };
    const preview = buildPostTargetPreview(
      makePost({ description: body, targetSettings: settings }),
      '',
      undefined,
    );
    expect(preview?.release.baseContent).toBe(body);
    expect(preview?.target.settings).toEqual(settings);
  });

  it('shows the saved privacy and publishing settings in the platform preview', () => {
    const targetSettings = {
      privacyLevel: 'private',
      musicUsageAccepted: true,
    };
    const preview = buildPostTargetPreview(
      makePost({ platform: Platform.TIKTOK, targetSettings }),
      '',
      undefined,
    );
    expect(preview?.target.settings).toEqual(targetSettings);
  });
  it.each([
    [undefined, IngredientCategory.IMAGE, 'feed'],
    [undefined, IngredientCategory.VIDEO, 'reel'],
    [{ placement: 'story' }, IngredientCategory.IMAGE, 'story'],
  ])(
    'shows an Instagram draft with settings %j and a %s as %s',
    (targetSettings, category, placement) => {
      const preview = buildPostTargetPreview(
        makePost({
          ingredients: [makeIngredient({ category })],
          platform: Platform.INSTAGRAM,
          targetSettings,
        }),
        '',
        undefined,
      );
      expect(preview?.target.settings).toEqual({ placement });
    },
  );
  it('returns null when the post has no resolved platform', () => {
    expect(
      buildPostTargetPreview(makePost({ platform: undefined }), '', undefined),
    ).toBeNull();
  });

  it('prefers the live description draft over the persisted description', () => {
    const preview = buildPostTargetPreview(
      makePost(),
      '<p>Draft caption</p>',
      undefined,
    );

    expect(preview?.release.baseContent).toBe('Draft caption');
    expect(preview?.target.settings).toEqual({});
  });

  it('strips HTML from the persisted description when no draft is present', () => {
    const preview = buildPostTargetPreview(makePost(), '', undefined);

    expect(preview?.release.baseContent).toBe('Hello world');
  });

  it('maps every attached ingredient onto release media, URL or not', () => {
    const preview = buildPostTargetPreview(
      makePost({
        ingredients: [
          makeIngredient({ cdnUrl: 'https://cdn.example.com/a.png' }),
          makeIngredient({
            category: IngredientCategory.VIDEO,
            id: 'ingredient-2',
            ingredientUrl: 'https://cdn.example.com/b.mp4',
          }),
          makeIngredient({ id: 'ingredient-3' }),
        ],
      }),
      '',
      undefined,
    );

    expect(preview?.release.media).toEqual([
      {
        assetId: 'ingredient-1',
        kind: 'image',
        order: 0,
        url: 'https://cdn.example.com/a.png',
      },
      {
        assetId: 'ingredient-2',
        kind: 'video',
        order: 1,
        url: 'https://cdn.example.com/b.mp4',
      },
      {
        assetId: 'ingredient-3',
        kind: 'image',
        order: 2,
        url: null,
      },
    ]);
  });

  it('hands the stored pixel size of an attached video to the preview', () => {
    const preview = buildPostTargetPreview(
      makePost({
        ingredients: [
          makeIngredient({
            category: IngredientCategory.VIDEO,
            id: 'reel',
            ingredientUrl: 'https://cdn.example.com/reel.mp4',
            metadataHeight: 1920,
            metadataWidth: 1080,
          }),
        ],
      }),
      '',
      undefined,
    );

    expect(preview?.release.media).toMatchObject([
      { assetId: 'reel', height: 1920, width: 1080 },
    ]);
  });

  it.each([
    ['the post visibility', PostVisibility.PRIVATE, {}, 'private'],
    ['the saved setting', undefined, { privacyStatus: 'unlisted' }, 'unlisted'],
    [
      'the narrower of both',
      PostVisibility.PUBLIC,
      { privacyStatus: 'private' },
      'private',
    ],
  ])(
    'gives a YouTube preview its privacy from %s',
    (_label, visibility, targetSettings, expected) => {
      const preview = buildPostTargetPreview(
        makePost({ platform: Platform.YOUTUBE, targetSettings, visibility }),
        '',
        undefined,
      );

      expect(preview?.target.settings.privacyStatus).toBe(expected);
    },
  );

  it('uses the post credential when present, falling back to a bare platform credential', () => {
    const credential = {
      externalHandle: 'genfeed',
      externalName: 'Genfeed',
      platform: Platform.TWITTER,
    } as ICredential;

    const withCredential = buildPostTargetPreview(makePost(), '', credential);
    expect(withCredential?.credential).toBe(credential);

    const withoutCredential = buildPostTargetPreview(makePost(), '', undefined);
    expect(withoutCredential?.credential.platform).toBe(Platform.TWITTER);
  });

  it('treats a missing ingredients array as empty media', () => {
    const preview = buildPostTargetPreview(
      makePost({ ingredients: undefined }),
      '',
      undefined,
    );

    expect(preview?.release.media).toEqual([]);
  });

  it('treats a post with a publication date as published even when no target ran', () => {
    const preview = buildPostTargetPreview(
      makePost({
        platform: Platform.INSTAGRAM,
        publicationDate: '2026-11-15T11:48:00.000Z',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
      'Imported carousel',
      undefined,
    );

    expect(preview?.target.executionState).toBe(TargetExecutionState.PUBLISHED);
  });

  it('shows a TikTok Inbox delivery as a draft, not as published', () => {
    const preview = buildPostTargetPreview(
      makePost({
        externalId: 'v_inbox_url~receipt',
        platform: Platform.TIKTOK,
        publicationDate: undefined,
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }),
      'Inbox clip',
      undefined,
    );

    expect(preview?.target.executionState).toBe(TargetExecutionState.DRAFT);
    expect(preview?.target.isProviderDraft).toBe(true);
  });

  it('still shows a TikTok post with a public URL as published', () => {
    const preview = buildPostTargetPreview(
      makePost({
        externalId: '7300000000000000000',
        platform: Platform.TIKTOK,
        targetExecutionState: TargetExecutionState.PUBLISHED,
        url: 'https://www.tiktok.com/@brand/video/7300000000000000000',
      }),
      'Live clip',
      undefined,
    );

    expect(preview?.target.executionState).toBe(TargetExecutionState.PUBLISHED);
  });

  it('carries a first comment as an attachment, and none when it is empty', () => {
    const withComment = buildPostTargetPreview(
      makePost(),
      '',
      undefined,
      '#closeup',
    );
    expect(withComment?.release.attachments).toMatchObject([
      { body: '#closeup', kind: ReleaseAttachmentKind.COMMENT },
    ]);

    const without = buildPostTargetPreview(makePost(), '', undefined);
    expect(without).not.toBeNull();
    expect(without?.release.attachments ?? []).toHaveLength(0);
  });
});
