import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import { runVideoGenerationBrief } from './run-video-generation-brief';

const sourceVideo = {
  assetId: 'original',
  durationSeconds: 5.25,
  width: 900,
  height: 1600,
};
const input = {
  sourceVideo,
  model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
  objective:
    'Change the outfit of @video_1 using @image_2, preserve the face from @image_1',
  surface: 'studio' as const,
  height: 1080,
  width: 1920,
  durationSeconds: 20,
  references: [
    { assetId: 'face', role: 'character' as const },
    { assetId: 'outfit', role: 'product' as const },
  ],
};

describe('source-video edit dispatch', () => {
  it.each([
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
  ])(
    'edits the exact source with %s and keeps identity images separate',
    (model) => {
      const result = runVideoGenerationBrief({
        ...input,
        model,
        videoReferenceIds: ['motion'],
      });
      expect(result.dispatch).toMatchObject({
        base_video: 'original',
        reference_images: ['face', 'outfit'],
        reference_videos: ['motion'],
      });
      expect(result.dispatch).not.toHaveProperty('start_image');
      expect(result.dispatch).not.toHaveProperty('duration');
      expect(result.dispatch).not.toHaveProperty('aspect_ratio');
      expect(result.evidence).toMatchObject({
        actionVerb: 'edit',
        output: { durationSeconds: 5.25, aspectRatio: '900:1600' },
      });
    },
  );
  it('edits the exact source with Muse Video 2 and keeps identity images and extra videos', () => {
    const result = runVideoGenerationBrief({
      ...input,
      model: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
      videoReferenceIds: ['motion'],
    });
    expect(result.dispatch).toMatchObject({
      base_video: 'original',
      reference_images: ['face', 'outfit'],
      reference_video_urls: ['motion'],
      resolution: '720p',
    });
    expect(result.dispatch).not.toHaveProperty('image');
    expect(result.evidence).toMatchObject({
      actionVerb: 'edit',
      output: { durationSeconds: 5.25, aspectRatio: '900:1600' },
    });
  });
  it.each(['unknown/video', MODEL_KEYS.REPLICATE_MINIMAX_H3])(
    'rejects unsupported routes %s instead of silently regenerating',
    (model) => {
      expect(() => runVideoGenerationBrief({ ...input, model })).toThrow(
        'Source-video editing requires',
      );
    },
  );
  it.each([
    { durationSeconds: 21 },
    { width: 699 },
    { height: 4554 },
    { width: 4553, height: 700 },
  ])('rejects invalid source dimensions/duration %j', (patch) => {
    expect(() =>
      runVideoGenerationBrief({
        ...input,
        sourceVideo: { ...sourceVideo, ...patch },
      }),
    ).toThrow();
  });
  it('refuses start/end frames instead of ignoring source preservation', () => {
    expect(() =>
      runVideoGenerationBrief({
        ...input,
        references: [{ assetId: 'start', role: 'first_frame' }],
      }),
    ).toThrow('cannot use start or end frames');
  });
  it('counts source and reference videos together', () => {
    expect(() =>
      runVideoGenerationBrief({
        ...input,
        videoReferenceIds: ['a', 'b', 'c', 'd', 'e'],
      }),
    ).toThrow('at most 5');
  });
});
