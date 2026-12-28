import {
  IngredientStatus,
  Platform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { CHANNEL_VIDEO_GENERATION_SOURCE } from '@genfeedai/contracts/constants/channel-video.constant';
import {
  PostListSerializer,
  PostSerializer,
  PublicPostSerializer,
} from '@serializers/server/content/post.serializer';
import { describe, expect, it } from 'vitest';

const convertingPost = {
  id: 'post-1',
  ingredients: [
    {
      generationSource: CHANNEL_VIDEO_GENERATION_SOURCE,
      id: 'copy-1',
      status: IngredientStatus.PROCESSING,
    },
  ],
  platform: Platform.INSTAGRAM,
  targetExecutionState: TargetExecutionState.SCHEDULED,
};

const readyPost = {
  ...convertingPost,
  id: 'post-2',
  ingredients: [
    { ...convertingPost.ingredients[0], status: IngredientStatus.GENERATED },
  ],
};

function attributesOf(document: unknown): Record<string, unknown> {
  return (document as { data: { attributes: Record<string, unknown> } }).data
    .attributes;
}

describe('post serialization while its channel video converts', () => {
  it.each([
    ['PostSerializer', PostSerializer],
    ['PostListSerializer', PostListSerializer],
  ])('%s flags only the post still converting', (_name, serializer) => {
    expect(
      attributesOf(serializer.serialize(convertingPost)).isConvertingVideo,
    ).toBe(true);
    expect(
      attributesOf(serializer.serialize(readyPost)).isConvertingVideo,
    ).toBe(false);
  });

  it('reads a post loaded without its media as not converting', () => {
    expect(
      attributesOf(
        PostSerializer.serialize({ ...convertingPost, ingredients: undefined }),
      ).isConvertingVideo,
    ).toBe(false);
  });

  it('sends retry and repeat times only to the member checking a scheduled post', () => {
    const timing = {
      lastAttemptAt: '2026-01-03T11:00:00.000Z',
      nextScheduledDate: '2026-01-03T13:00:00.000Z',
    };
    const scheduled = { ...readyPost, ...timing };
    expect(attributesOf(PostSerializer.serialize(scheduled))).toMatchObject(
      timing,
    );
    const visible = attributesOf(PublicPostSerializer.serialize(scheduled));
    expect(visible).not.toHaveProperty('lastAttemptAt');
    expect(visible).not.toHaveProperty('nextScheduledDate');
  });
  it('keeps the flag out of public post responses', () => {
    expect(
      attributesOf(PublicPostSerializer.serialize(convertingPost)),
    ).not.toHaveProperty('isConvertingVideo');
  });
});
