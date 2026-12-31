import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileRemainingVideoGenerationBrief } from '@api/services/generation-brief/compile-remaining-video-generation-brief';
import {
  describeFrameImageViolation,
  describeReferenceVideoViolation,
  getProviderVideoInputLimits,
  requireProviderVideoInputLimits,
} from '@api/services/generation-brief/provider-video-input-limits';
import { REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES } from '@api/services/generation-brief/remaining-video-generation-brief-families';
import { videoGenerationBriefSchema } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import {
  MODEL_KEYS,
  SOURCE_VIDEO_EDIT_LIMITS,
} from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

interface RecordedSchema {
  _source: string;
  properties: Record<
    string,
    { description?: string; maximum?: number; minimum?: number }
  >;
}

function recorded(name: string): RecordedSchema {
  return JSON.parse(
    readFileSync(
      join(__dirname, 'fixtures/provider-schemas', `${name}.input.schema.json`),
      'utf8',
    ),
  ) as RecordedSchema;
}

const MODELS = [
  { file: 'kling-v4', modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4 },
  {
    file: 'kling-v4-flash',
    modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
  },
  {
    file: 'muse-video-2',
    modelKey: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
  },
] as const;

describe('the limits the page states', () => {
  it.each(MODELS)('are the ones $file is checked with', ({ modelKey }) => {
    const limits = requireProviderVideoInputLimits(modelKey);

    // The same objects, not equal copies that can drift apart.
    expect(limits.referenceVideoSeconds).toBe(
      SOURCE_VIDEO_EDIT_LIMITS[modelKey].seconds,
    );
    expect(limits.referenceVideoSidePx).toBe(
      SOURCE_VIDEO_EDIT_LIMITS[modelKey].sidePx,
    );
  });
});

function familyFor(modelKey: string) {
  const family = REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES.find((entry) =>
    entry.profiles.some((profile) => profile.modelKey === modelKey),
  );
  if (!family) throw new Error(`No family for ${modelKey}`);
  return family;
}

function brief(overrides: Record<string, unknown>) {
  return videoGenerationBriefSchema.parse({
    constraints: [],
    fidelityMode: 'guided',
    intent: { objective: 'the player returns a lob' },
    mediaKind: 'video',
    output: { aspectRatio: '9:16', durationSeconds: 5 },
    version: 1,
    ...overrides,
  });
}

describe.each(MODELS)(
  'provider input limits for $modelKey',
  ({ file, modelKey }) => {
    const schema = recorded(file);
    const limits = getProviderVideoInputLimits(modelKey);

    it('cites the schema it was recorded from', () => {
      expect(limits?.source).toBe(schema._source);
    });

    it('pins the clip length to the recorded schema', () => {
      expect(limits?.clipSeconds).toEqual({
        max: schema.properties.duration.maximum,
        min: schema.properties.duration.minimum,
      });
    });

    it('pins reference video length, size and combined length to the recorded schema', () => {
      const text = schema.properties.reference_videos.description ?? '';
      const lengths = /(\d+)-(\d+) seconds each/.exec(text);
      const sides = /(\d+)-(\d+)px per side/.exec(text);
      const total = /(\d+) seconds in total/.exec(text);

      expect(limits?.referenceVideoSeconds).toEqual({
        max: Number(lengths?.[2]),
        min: Number(lengths?.[1]),
      });
      expect(limits?.referenceVideoSidePx).toEqual({
        max: Number(sides?.[2]),
        min: Number(sides?.[1]),
      });
      expect(limits?.referenceVideosTotalSeconds).toBe(
        // The current Kling README caps combined input at the clip maximum.
        total ? Number(total[1]) : limits?.clipSeconds.max,
      );
    });

    it('pins the frame image size and aspect to the recorded schema', () => {
      const text = schema.properties.start_image.description ?? '';
      const side = /min (\d+)px/.exec(text);
      const aspect = /between (\d+):(\d+) and (\d+):(\d+)/.exec(text);

      expect(limits?.frameImage.minSidePx).toBe(Number(side?.[1]));
      expect(limits?.frameImage.aspect).toEqual({
        max: Number(aspect?.[3]) / Number(aspect?.[4]),
        min: Number(aspect?.[1]) / Number(aspect?.[2]),
      });
    });

    it('pins the image cap to the recorded schema', () => {
      const text = schema.properties.reference_images.description ?? '';

      expect(limits?.imagesInTotal).toBe(
        Number(/Up to (\d+) images/.exec(text)?.[1]),
      );
    });

    it('carries the limits into the capability profile', () => {
      const profile = familyFor(modelKey).profiles.find(
        (candidate) => candidate.modelKey === modelKey,
      );

      expect(profile?.duration.maxSeconds).toBe(limits?.clipSeconds.max);
      expect(profile?.duration.minSeconds).toBe(limits?.clipSeconds.min);
      expect(profile?.maxVideoReferences).toBe(limits?.referenceVideoCount);
      expect(profile?.references.max).toBe(limits?.imagesInTotal);
    });

    it('rejects a clip longer than the provider allows instead of shortening it', () => {
      const tooLong = (limits?.clipSeconds.max ?? 0) + 1;

      expect(() =>
        compileRemainingVideoGenerationBrief({
          brief: brief({
            output: { aspectRatio: '9:16', durationSeconds: tooLong },
          }),
          family: familyFor(modelKey),
          modelKey,
        }),
      ).toThrow(`${tooLong} s was requested`);
    });

    it('keeps the longest clip the provider allows', () => {
      const { dispatch } = compileRemainingVideoGenerationBrief({
        brief: brief({
          output: {
            aspectRatio: '9:16',
            durationSeconds: limits?.clipSeconds.max,
          },
        }),
        family: familyFor(modelKey),
        modelKey,
      });

      expect(dispatch.duration).toBe(limits?.clipSeconds.max);
    });

    it('sends a motion block-out and a turnaround together as reference videos', () => {
      const { dispatch } = compileRemainingVideoGenerationBrief({
        brief: brief({
          references: [
            { assetId: 'block-out', role: 'reference_video' },
            { assetId: 'turnaround', role: 'reference_video' },
          ],
        }),
        family: familyFor(modelKey),
        modelKey,
      });

      const videoField = familyFor(modelKey).spec.videoReferenceField;
      expect(videoField ? dispatch[videoField] : undefined).toEqual([
        'block-out',
        'turnaround',
      ]);
    });

    it('counts the start frame against the image cap', () => {
      const cap = limits?.imagesInTotal ?? 0;

      expect(() =>
        compileRemainingVideoGenerationBrief({
          brief: brief({
            references: [
              { assetId: 'start', role: 'first_frame' },
              ...Array.from({ length: cap }, (_, index) => ({
                assetId: `reference-${index}`,
                role: 'character',
              })),
            ],
          }),
          family: familyFor(modelKey),
          modelKey,
        }),
      ).toThrow(new RegExp(`at most ${cap} image references`));
    });
  },
);

describe('describeReferenceVideoViolation', () => {
  const limits = requireProviderVideoInputLimits(
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
  );

  it('rejects the 540x960 block-out that Kling 4.0 refused with E006', () => {
    expect(
      describeReferenceVideoViolation(limits, {
        height: 960,
        seconds: 5,
        width: 540,
      }),
    ).toMatch(/at least 700 px.*width 540/);
  });

  it('accepts a 720x1280 block-out', () => {
    expect(
      describeReferenceVideoViolation(limits, {
        height: 1280,
        seconds: 5,
        width: 720,
      }),
    ).toBeUndefined();
  });

  it('rejects a video wider than 5:2 or taller than 2:5', () => {
    for (const [width, height] of [
      [2900, 1000],
      [1000, 2600],
    ]) {
      expect(
        describeReferenceVideoViolation(limits, { height, seconds: 5, width }),
      ).toMatch(/aspect ratio between 2:5 and 5:2/);
    }
  });

  it('accepts a video at exactly 5:2', () => {
    expect(
      describeReferenceVideoViolation(limits, {
        height: 1000,
        seconds: 5,
        width: 2500,
      }),
    ).toBeUndefined();
  });

  it('rejects a file over 300 MB and accepts one at 300 MB', () => {
    const video = { height: 1280, seconds: 5, width: 720 };
    expect(
      describeReferenceVideoViolation(limits, { ...video, bytes: 300_000_001 }),
    ).toMatch(/at most 300 MB/);
    expect(
      describeReferenceVideoViolation(limits, { ...video, bytes: 300_000_000 }),
    ).toBeUndefined();
  });

  it('passes a video whose size is unknown', () => {
    expect(
      describeReferenceVideoViolation(limits, { seconds: 5 }),
    ).toBeUndefined();
  });
});

describe('describeFrameImageViolation', () => {
  const limits = requireProviderVideoInputLimits(
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
  );

  it('rejects a frame under 300 px on its short side', () => {
    expect(
      describeFrameImageViolation(
        limits,
        { height: 512, width: 288 },
        'start frame',
      ),
    ).toMatch(/start frame must be at least 300 px.*288x512/);
  });

  it('rejects a frame wider than 5:2 or taller than 2:5', () => {
    expect(
      describeFrameImageViolation(
        limits,
        { height: 400, width: 1200 },
        'end frame',
      ),
    ).toMatch(/aspect ratio between 2:5 and 5:2.*1200x400/);
    expect(
      describeFrameImageViolation(
        limits,
        { height: 1200, width: 400 },
        'end frame',
      ),
    ).toMatch(/aspect ratio/);
  });

  it('accepts a 9:16 and a 2:5 frame, and a frame of unknown size', () => {
    for (const image of [
      { height: 1920, width: 1080 },
      { height: 1000, width: 400 },
      {},
    ]) {
      expect(
        describeFrameImageViolation(limits, image, 'start frame'),
      ).toBeUndefined();
    }
  });
});
