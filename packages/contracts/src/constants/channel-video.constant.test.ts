import { describe, expect, it } from 'vitest';
import { IngredientStatus, TargetExecutionState } from '..';
import {
  CHANNEL_VIDEO_GENERATION_SOURCE,
  isConvertingChannelVideo,
} from './channel-video.constant';

const pendingCopy = {
  generationSource: CHANNEL_VIDEO_GENERATION_SOURCE,
  status: IngredientStatus.PROCESSING,
};

describe('isConvertingChannelVideo', () => {
  it('is true while a scheduled post waits for its copy', () => {
    expect(
      isConvertingChannelVideo(TargetExecutionState.SCHEDULED, [pendingCopy]),
    ).toBe(true);
  });

  it.each([
    ['a finished copy', { ...pendingCopy, status: IngredientStatus.GENERATED }],
    ['a failed copy', { ...pendingCopy, status: IngredientStatus.FAILED }],
    [
      'other media still processing',
      { ...pendingCopy, generationSource: null },
    ],
  ])('is false for %s', (_name, media) => {
    expect(
      isConvertingChannelVideo(TargetExecutionState.SCHEDULED, [media]),
    ).toBe(false);
  });

  it('is false once the post was paused or has no media', () => {
    expect(
      isConvertingChannelVideo(TargetExecutionState.PAUSED, [pendingCopy]),
    ).toBe(false);
    expect(isConvertingChannelVideo(TargetExecutionState.SCHEDULED, [])).toBe(
      false,
    );
  });
});
