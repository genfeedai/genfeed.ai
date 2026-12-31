import {
  IngredientCategory,
  Platform,
  PostCategory,
  PostVisibility,
} from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  getComposerTargetSettings,
  getPostCategoryForMedia,
  getPostMediaRequirement,
  getUnmetPostMediaRequirements,
  isPostMediaRequirementMet,
  isYoutubeImagePost,
  MAX_POST_MEDIA_ITEMS,
  mergePostMedia,
} from './post-media.helper';

function media(id: string, category: IngredientCategory): IIngredient {
  return { category, id } as IIngredient;
}

describe('getPostMediaRequirement', () => {
  it.each([
    [[], 'none'],
    [[Platform.TWITTER], 'none'],
    [[Platform.INSTAGRAM], 'media'],
    [[Platform.LINKEDIN], 'none'],
    [[Platform.THREADS, Platform.REDDIT, Platform.MASTODON], 'none'],
    [[Platform.TWITTER, Platform.FACEBOOK], 'none'],
    [[Platform.PINTEREST], 'media'],
    [[Platform.SNAPCHAT], 'media'],
    [[Platform.YOUTUBE], 'video'],
    [[Platform.INSTAGRAM, Platform.TIKTOK], 'video'],
  ])('%j needs %s', (platforms, expected) => {
    expect(getPostMediaRequirement(platforms)).toBe(expected);
  });
});

describe('isPostMediaRequirementMet', () => {
  const image = media('image-1', IngredientCategory.IMAGE);
  const video = media('video-1', IngredientCategory.VIDEO);

  it.each([
    ['none', [], true],
    ['media', [], false],
    ['media', [image], true],
    ['video', [image], false],
    ['video', [image, video], true],
  ] as const)('%s with %j is %s', (requirement, items, expected) => {
    expect(isPostMediaRequirementMet(requirement, items)).toBe(expected);
  });
});

describe('mergePostMedia', () => {
  it('appends new items in pick order and ignores repeats', () => {
    const first = media('a', IngredientCategory.IMAGE);
    const second = media('b', IngredientCategory.VIDEO);

    expect(
      mergePostMedia([first], [second, first]).map((item) => item.id),
    ).toEqual(['a', 'b']);
  });

  it('caps the attachment count', () => {
    const picked = Array.from({ length: MAX_POST_MEDIA_ITEMS + 3 }, (_, i) =>
      media(`item-${i}`, IngredientCategory.IMAGE),
    );

    expect(mergePostMedia([], picked)).toHaveLength(MAX_POST_MEDIA_ITEMS);
  });
});

describe('getPostCategoryForMedia', () => {
  it.each([
    [[], undefined],
    [[IngredientCategory.IMAGE], PostCategory.IMAGE],
    [[IngredientCategory.GIF], PostCategory.IMAGE],
    [[IngredientCategory.VIDEO], PostCategory.VIDEO],
    [[IngredientCategory.IMAGE, IngredientCategory.VIDEO], PostCategory.VIDEO],
    [[IngredientCategory.MUSIC], undefined],
  ])('%j is %s', (categories, expected) => {
    expect(
      getPostCategoryForMedia(categories.map((c, i) => media(`m-${i}`, c))),
    ).toBe(expected);
  });
});

describe('getUnmetPostMediaRequirements', () => {
  const image = media('image-1', IngredientCategory.IMAGE);
  const video = media('video-1', IngredientCategory.VIDEO);

  it.each([
    [
      'nothing attached',
      [Platform.YOUTUBE, Platform.INSTAGRAM, Platform.TWITTER],
      [],
      [
        { platform: Platform.YOUTUBE, requirement: 'video' },
        { platform: Platform.INSTAGRAM, requirement: 'media' },
      ],
    ],
    [
      'an image attached',
      [Platform.YOUTUBE, Platform.INSTAGRAM],
      [image],
      [{ platform: Platform.YOUTUBE, requirement: 'video' }],
    ],
    ['a video attached', [Platform.YOUTUBE, Platform.INSTAGRAM], [video], []],
    ['text-only destinations', [Platform.TWITTER, Platform.LINKEDIN], [], []],
  ])('with %s', (_label, platforms, attached, expected) => {
    expect(getUnmetPostMediaRequirements(platforms, attached)).toEqual(
      expected,
    );
  });
});

describe('isYoutubeImagePost', () => {
  const image = media('image-1', IngredientCategory.IMAGE);
  const video = media('video-1', IngredientCategory.VIDEO);

  it.each([
    ['images on YouTube', [Platform.YOUTUBE, Platform.TWITTER], [image], true],
    ['a video on YouTube', [Platform.YOUTUBE], [video], false],
    ['nothing attached', [Platform.YOUTUBE], [], false],
    ['images elsewhere', [Platform.INSTAGRAM], [image], false],
  ])('%s: %s', (_label, platforms, attached, expected) => {
    expect(isYoutubeImagePost(platforms, attached)).toBe(expected);
  });
});

describe('getComposerTargetSettings', () => {
  it.each([
    [undefined, [IngredientCategory.VIDEO], {}],
    [
      Platform.INSTAGRAM,
      [IngredientCategory.VIDEO],
      { targetSettings: { aiGenerated: true, placement: 'reel' } },
    ],
    [
      Platform.INSTAGRAM,
      [IngredientCategory.IMAGE],
      { targetSettings: { aiGenerated: true, placement: 'feed' } },
    ],
    [
      Platform.INSTAGRAM,
      [IngredientCategory.IMAGE, IngredientCategory.VIDEO],
      { targetSettings: { aiGenerated: true, placement: 'feed' } },
    ],
    [
      Platform.INSTAGRAM,
      [],
      { targetSettings: { aiGenerated: true, placement: 'feed' } },
    ],
    [Platform.TIKTOK, [IngredientCategory.VIDEO], {}],
    [
      Platform.YOUTUBE,
      [IngredientCategory.VIDEO],
      { targetSettings: { privacyStatus: 'unlisted' } },
    ],
  ])('resolves %s media %j to %j', (platform, categories, expected) => {
    expect(
      getComposerTargetSettings(
        platform,
        categories.map((category, index) => media(String(index), category)),
        PostVisibility.UNLISTED,
      ),
    ).toEqual(expected);
  });

  it.each([true, false])(
    'passes the declared audience %s through',
    (answer) => {
      expect(
        getComposerTargetSettings(
          Platform.YOUTUBE,
          [],
          PostVisibility.PUBLIC,
          answer,
        ),
      ).toEqual({
        targetSettings: { madeForKids: answer, privacyStatus: 'public' },
      });
    },
  );
});
