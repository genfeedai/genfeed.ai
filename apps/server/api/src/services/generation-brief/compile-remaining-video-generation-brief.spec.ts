import { compileRemainingVideoGenerationBrief } from '@api/services/generation-brief/compile-remaining-video-generation-brief';
import { GenerationBriefCompileError } from '@api/services/generation-brief/generation-brief-compile.error';
import { REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES } from '@api/services/generation-brief/remaining-video-generation-brief-families';
import { videoGenerationBriefSchema } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

function familyFor(modelKey: string) {
  const family = REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES.find((entry) =>
    entry.profiles.some((profile) => profile.modelKey === modelKey),
  );
  if (!family) {
    throw new Error(`No remaining video family for ${modelKey}`);
  }
  return family;
}

describe('compileRemainingVideoGenerationBrief', () => {
  it('compiles Veo 3 Fast with duration and aspect ratio', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'waves hitting a cliff at dusk' },
      mediaKind: 'video',
      output: { aspectRatio: '16:9', durationSeconds: 8 },
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_FAST),
      modelKey: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_FAST,
    });

    expect(result.dispatch.prompt).toBe('waves hitting a cliff at dusk');
    expect(result.dispatch.aspect_ratio).toBe('16:9');
    expect(result.dispatch.duration).toBe(8);
  });

  it('compiles P-Video 2 with the first frame, resolution and prompt upsampling', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a product spinning on a table' },
      mediaKind: 'video',
      output: {
        aspectRatio: '9:16',
        durationSeconds: 12,
        resolution: '1080p',
      },
      references: [
        { assetId: 'https://cdn.example.com/start.png', role: 'first_frame' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2),
      modelKey: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2,
    });

    expect(result.dispatch).toEqual({
      aspect_ratio: '9:16',
      duration: 10,
      image: 'https://cdn.example.com/start.png',
      prompt: 'a product spinning on a table',
      prompt_upsampling: true,
      resolution: '1080p',
    });
  });

  it('compiles P-Video 2 Pro with its mode, upsampler, 15 s ceiling and 1080p', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a reaction shot, then a phone screen' },
      mediaKind: 'video',
      output: {
        aspectRatio: '9:16',
        durationSeconds: 12,
        resolution: '1080p',
      },
      references: [
        { assetId: 'https://cdn.example.com/start.png', role: 'first_frame' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2_PRO),
      modelKey: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2_PRO,
    });

    expect(result.dispatch).toEqual({
      aspect_ratio: '9:16',
      duration: 12,
      image: 'https://cdn.example.com/start.png',
      mode: 'speed',
      prompt: 'a reaction shot, then a phone screen',
      prompt_upsampler: 'turbo',
      resolution: '1080p',
    });
  });

  it('preserves creative direction in the provider prompt and evidence', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: {
        cinematography: 'handheld',
        composition: 'dolly, wide',
        lighting: 'natural',
        motion: 'slow',
        objective: 'the product turns to camera',
        scene: 'a daylight studio',
        visualDirection: 'editorial',
      },
      mediaKind: 'video',
      output: { aspectRatio: '16:9', durationSeconds: 8 },
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_FAST),
      modelKey: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_FAST,
    });

    expect(result.dispatch.prompt).toBe(
      'the product turns to camera. a daylight studio. dolly, wide. natural. handheld. slow. editorial',
    );
    expect(result.evidence.appliedFields).toEqual(
      expect.arrayContaining([
        'intent.cinematography',
        'intent.composition',
        'intent.lighting',
        'intent.motion',
        'intent.scene',
        'intent.visualDirection',
      ]),
    );
  });

  it.each([
    [undefined, 6],
    [5, 6],
    [8, 6],
    [9, 10],
    [15, 10],
  ])(
    'dispatches a provider-supported Hailuo 2.3 Fast duration for a requested %s s',
    (durationSeconds, expected) => {
      const brief = videoGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'off',
        intent: { objective: 'the product turns to camera' },
        mediaKind: 'video',
        output: durationSeconds === undefined ? {} : { durationSeconds },
        references: [{ assetId: 'frame-1', role: 'first_frame' }],
        version: 1,
      });

      const result = compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST),
        modelKey: MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
      });

      expect(result.dispatch.duration).toBe(expected);
      expect(result.dispatch.resolution).toBe('768p');
    },
  );

  it.each([
    [undefined, 6],
    [5, 6],
    [10, 6],
    [15, 6],
  ])(
    'caps Hailuo 2.3 Fast at 6 s on 1080p for a requested %s s',
    (durationSeconds, expected) => {
      const brief = videoGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'off',
        intent: { objective: 'the product turns to camera' },
        mediaKind: 'video',
        output:
          durationSeconds === undefined
            ? { resolution: '1080p' }
            : { durationSeconds, resolution: '1080p' },
        references: [{ assetId: 'frame-1', role: 'first_frame' }],
        version: 1,
      });

      const result = compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST),
        modelKey: MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
      });

      expect(result.dispatch.duration).toBe(expected);
      expect(result.dispatch.resolution).toBe('1080p');
    },
  );

  it.each([
    [MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3, 'image', 'first_frame_image'],
    [
      MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
      'first_frame_image',
      'image',
    ],
  ])(
    'sends the %s first frame as %s and not %s',
    (modelKey, expectedField, otherField) => {
      const brief = videoGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'off',
        intent: { objective: 'the product turns to camera' },
        mediaKind: 'video',
        output: {},
        references: [{ assetId: 'frame-1', role: 'first_frame' }],
        version: 1,
      });

      const result = compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(modelKey),
        modelKey,
      });

      expect(result.dispatch[expectedField]).toBe('frame-1');
      expect(result.dispatch).not.toHaveProperty(otherField);
    },
  );

  it.each([
    [MODEL_KEYS.REPLICATE_MINIMAX_H3_LITE, '480P', '480P'],
    [MODEL_KEYS.REPLICATE_MINIMAX_H3_LITE, undefined, '768P'],
    [MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED, undefined, undefined],
  ])(
    'compiles %s at %s with resolution %s and H3 field names',
    (modelKey, requested, expectedResolution) => {
      const brief = videoGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'off',
        intent: { objective: 'the product turns to camera' },
        mediaKind: 'video',
        output:
          requested === undefined
            ? { durationSeconds: 8 }
            : { durationSeconds: 8, resolution: requested },
        references: [
          { assetId: 'frame-1', role: 'first_frame' },
          { assetId: 'frame-9', role: 'last_frame' },
          { assetId: 'look-1', role: 'style' },
        ],
        version: 1,
      });

      const result = compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(modelKey),
        modelKey,
      });

      expect(result.dispatch).toMatchObject({
        duration: 8,
        first_frame_image: 'frame-1',
        last_frame_image: 'frame-9',
        ratio: '16:9',
        reference_image_urls: ['look-1'],
      });
      expect(result.dispatch.resolution).toBe(expectedResolution);
    },
  );

  it('sends the Kling Avatar V2 portrait as image, with no clip-length or frame fields', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'the host greets the viewer' },
      mediaKind: 'video',
      output: { durationSeconds: 5 },
      references: [{ assetId: 'portrait-1', role: 'first_frame' }],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_AVATAR_V2),
      modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_AVATAR_V2,
    });

    expect(result.dispatch.image).toBe('portrait-1');
    expect(result.dispatch).not.toHaveProperty('start_image');
    expect(result.dispatch).not.toHaveProperty('duration');
    expect(result.dispatch).not.toHaveProperty('aspect_ratio');
  });

  it('requires a first frame for Kling v2.1', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'the product turns to camera' },
      mediaKind: 'video',
      output: { durationSeconds: 5 },
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1),
        modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1,
      }),
    ).toThrow(GenerationBriefCompileError);
  });

  it('maps first_frame onto start_image for Kling', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'the product turns to camera' },
      mediaKind: 'video',
      output: { aspectRatio: '9:16', durationSeconds: 5 },
      references: [{ assetId: 'frame-1', role: 'first_frame' }],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1),
      modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1,
    });

    expect(result.dispatch.start_image).toBe('frame-1');
  });

  it('omits seeds for Sora profiles that do not expose a seed field', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'waves hitting a cliff at dusk' },
      mediaKind: 'video',
      output: { aspectRatio: '16:9', durationSeconds: 8 },
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_OPENAI_SORA_2),
      modelKey: MODEL_KEYS.REPLICATE_OPENAI_SORA_2,
      seed: 42,
    });

    expect(result.dispatch).not.toHaveProperty('seed');
  });

  it('rejects a last frame when the selected profile exposes only a start image', () => {
    const modelKey = MODEL_KEYS.FAL_KLING_VIDEO_V3_PRO;
    const family = familyFor(modelKey);
    const profile = family.profiles.find(
      (candidate) => candidate.modelKey === modelKey,
    );
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'strict',
      intent: { objective: 'the product turns to camera' },
      mediaKind: 'video',
      output: { aspectRatio: '9:16', durationSeconds: 5 },
      references: [{ assetId: 'last-frame-1', role: 'last_frame' }],
      version: 1,
    });

    expect(profile?.references.roles).toEqual(['subject', 'first_frame']);
    expect(() =>
      compileRemainingVideoGenerationBrief({ brief, family, modelKey }),
    ).toThrow(GenerationBriefCompileError);
  });

  it('dispatches Seedance 2.5 published draft resolution explicitly', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a premium product reveal' },
      mediaKind: 'video',
      output: { resolution: '480p' },
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5),
      modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    });

    expect(result.dispatch.resolution).toBe('480p');
    expect(result.evidence.output.resolution).toBe('480p');
  });

  it('rejects a Seedance last frame without its required first frame', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'arrive at the final composition' },
      mediaKind: 'video',
      output: {},
      references: [{ assetId: 'end-frame-1', role: 'last_frame' }],
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5),
        modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      }),
    ).toThrow('requires a first-frame reference');
  });

  it('maps Kling v3 native quality onto mode', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a cinematic launch sequence' },
      mediaKind: 'video',
      output: { resolution: '4k' },
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO),
      modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO,
    });

    expect(result.dispatch.mode).toBe('4k');
  });

  it('rejects a resolution the selected model does not advertise', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a cinematic launch sequence' },
      mediaKind: 'video',
      output: { resolution: '360p' },
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_FAST),
        modelKey: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_FAST,
      }),
    ).toThrow(GenerationBriefCompileError);
  });

  it('dispatches Seedance native video references', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'Follow the movement language of the clip' },
      mediaKind: 'video',
      output: { resolution: '720p' },
      references: [{ assetId: 'video-1', role: 'reference_video' }],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5),
      modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    });

    expect(result.dispatch.reference_videos).toEqual(['video-1']);
  });

  it('dispatches Seedance 2.5 last-frame interpolation through the documented field', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'Move between the supplied keyframes' },
      mediaKind: 'video',
      output: { resolution: '720p' },
      references: [
        { assetId: 'start-frame', role: 'first_frame' },
        { assetId: 'end-frame', role: 'last_frame' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5),
      modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    });

    expect(result.dispatch).toMatchObject({
      aspect_ratio: 'adaptive',
      image: 'start-frame',
      last_frame_image: 'end-frame',
    });
  });

  it('turns a Seedance start image into a reference when a video reference is present', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'Follow the supplied source' },
      mediaKind: 'video',
      output: {},
      references: [
        { assetId: 'start-frame', role: 'first_frame' },
        { assetId: 'source-video', role: 'reference_video' },
      ],
      version: 1,
    });

    for (const modelKey of [
      MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_0,
      MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_0_FAST,
      MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    ]) {
      const result = compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(modelKey),
        modelKey,
      });

      expect(result.dispatch).not.toHaveProperty('image');
      expect(result.dispatch.reference_images).toEqual(['start-frame']);
      expect(result.dispatch.reference_videos).toEqual(['source-video']);
    }
  });

  it('sends several Seedance still references with a video reference and no frame field', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'The players rally on the court' },
      mediaKind: 'video',
      output: { resolution: '720p' },
      references: [
        { assetId: 'player-a', role: 'subject' },
        { assetId: 'player-b', role: 'subject' },
        { assetId: 'rally-clip', role: 'reference_video' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5),
      modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    });

    expect(result.dispatch).not.toHaveProperty('image');
    expect(result.dispatch).not.toHaveProperty('last_frame_image');
    expect(result.dispatch.reference_images).toEqual(['player-a', 'player-b']);
    expect(result.dispatch.reference_videos).toEqual(['rally-clip']);
    expect(result.evidence.appliedFields).not.toContain(
      'references.first_frame',
    );
    expect(result.evidence.appliedFields).toEqual(
      expect.arrayContaining([
        'references.subject',
        'references.reference_video',
      ]),
    );
  });

  it('keeps a lone Seedance start image on the image field', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'Bring the still to life' },
      mediaKind: 'video',
      output: { resolution: '720p' },
      references: [{ assetId: 'start-frame', role: 'first_frame' }],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5),
      modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    });

    expect(result.dispatch.image).toBe('start-frame');
    expect(result.dispatch).not.toHaveProperty('reference_images');
  });

  it('rejects Seedance first and last frames combined with a video reference', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'Follow the supplied source' },
      mediaKind: 'video',
      output: { resolution: '720p' },
      references: [
        { assetId: 'start-frame', role: 'first_frame' },
        { assetId: 'end-frame', role: 'last_frame' },
        { assetId: 'source-video', role: 'reference_video' },
      ],
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5),
        modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      }),
    ).toThrow('cannot combine');
  });

  it('sends Seedance 2.5 identity stills with the start frame as a reference (#4652)', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'strict',
      intent: { objective: 'The founder walks through the workshop' },
      mediaKind: 'video',
      output: { resolution: '720p' },
      references: [
        { assetId: 'start-frame', role: 'first_frame' },
        { assetId: 'character-front', role: 'character' },
        { assetId: 'character-profile', role: 'character' },
        { assetId: 'hero-product', role: 'product' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5),
      modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    });

    expect(result.dispatch).not.toHaveProperty('image');
    expect(result.dispatch.reference_images).toEqual([
      'start-frame',
      'character-front',
      'character-profile',
      'hero-product',
    ]);
    expect(result.dispatch).not.toHaveProperty('reference_videos');
    expect(result.evidence.omittedSignals).toEqual([]);
    expect(result.evidence.appliedFields).toEqual(
      expect.arrayContaining([
        'references.subject',
        'references.character',
        'references.product',
      ]),
    );
  });

  it('sends Seedance 2.5 identity stills without a start frame', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'strict',
      intent: { objective: 'The same presenter on a rooftop at dusk' },
      mediaKind: 'video',
      output: { resolution: '720p' },
      references: [
        { assetId: 'character-front', role: 'character' },
        { assetId: 'brand-palette', role: 'style' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5),
      modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    });

    expect(result.dispatch).not.toHaveProperty('image');
    expect(result.dispatch.reference_images).toEqual([
      'character-front',
      'brand-palette',
    ]);
    expect(result.evidence.appliedFields).not.toContain(
      'references.first_frame',
    );
    expect(result.evidence.appliedFields).toEqual(
      expect.arrayContaining(['references.character', 'references.style']),
    );
  });

  it('never encodes Seedance identity stills as video references', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'strict',
      intent: { objective: 'Match the motion of the clip with our presenter' },
      mediaKind: 'video',
      output: { resolution: '720p' },
      references: [
        { assetId: 'character-front', role: 'character' },
        { assetId: 'motion-clip', role: 'reference_video' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5),
      modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    });

    expect(result.dispatch.reference_images).toEqual(['character-front']);
    expect(result.dispatch.reference_videos).toEqual(['motion-clip']);
  });

  it('rejects Seedance 2.5 identity stills on a last-frame interpolation', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'strict',
      intent: { objective: 'Move between the keyframes with the same person' },
      mediaKind: 'video',
      output: { resolution: '720p' },
      references: [
        { assetId: 'start-frame', role: 'first_frame' },
        { assetId: 'end-frame', role: 'last_frame' },
        { assetId: 'character-front', role: 'character' },
      ],
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5),
        modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      }),
    ).toThrow('cannot combine');
  });

  it('caps Seedance 2.0 identity stills at its nine-image ceiling', () => {
    const withinCeiling = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'strict',
      intent: { objective: 'A product walkthrough with the same host' },
      mediaKind: 'video',
      output: {},
      references: [
        { assetId: 'start-frame', role: 'first_frame' },
        ...Array.from({ length: 8 }, (_, index) => ({
          assetId: `sheet-${index + 1}`,
          role: 'character' as const,
        })),
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief: withinCeiling,
      family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_0),
      modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_0,
    });
    expect(result.dispatch.reference_images).toHaveLength(9);

    const overflow = videoGenerationBriefSchema.parse({
      ...withinCeiling,
      references: [
        ...withinCeiling.references,
        { assetId: 'sheet-9', role: 'character' },
      ],
    });
    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief: overflow,
        family: familyFor(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_0),
        modelKey: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_0,
      }),
    ).toThrow('accepts at most 9 image references');
  });

  it('fails closed in strict fidelity when a Seedance profile has no identity field', () => {
    const modelKey = MODEL_KEYS.FAL_SEEDANCE_2_0;
    const family = familyFor(modelKey);
    const profile = family.profiles.find(
      (candidate) => candidate.modelKey === modelKey,
    );
    expect(profile?.references.nativeFields).not.toContain('reference_images');

    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'strict',
      intent: { objective: 'The presenter turns to camera' },
      mediaKind: 'video',
      output: {},
      references: [
        { assetId: 'start-frame', role: 'first_frame' },
        { assetId: 'character-front', role: 'character' },
      ],
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({ brief, family, modelKey }),
    ).toThrow('cannot honor required references.character');
  });

  it('rejects Kling Omni video references in incompatible 4K mode', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'Follow the movement language of the clip' },
      mediaKind: 'video',
      output: { resolution: '4k' },
      references: [{ assetId: 'video-1', role: 'reference_video' }],
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO),
        modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO,
      }),
    ).toThrow(GenerationBriefCompileError);
  });

  it('dispatches Kling Omni video references outside 4K mode', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'Follow the movement language of the clip' },
      mediaKind: 'video',
      output: { resolution: 'pro' },
      references: [{ assetId: 'video-1', role: 'reference_video' }],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO),
      modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO,
    });

    expect(result.dispatch.reference_video).toBe('video-1');
  });

  it('rejects more than one Kling Omni video reference', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'Follow both movement clips' },
      mediaKind: 'video',
      output: { resolution: 'pro' },
      references: [
        { assetId: 'video-1', role: 'reference_video' },
        { assetId: 'video-2', role: 'reference_video' },
      ],
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO),
        modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO,
      }),
    ).toThrow('at most 1 video reference');
  });

  it('applies Kling Omni reduced image-reference cap when video is present', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'Follow the character and movement references' },
      mediaKind: 'video',
      output: { resolution: 'pro' },
      references: [
        { assetId: 'start-frame', role: 'first_frame' },
        ...Array.from({ length: 5 }, (_, index) => ({
          assetId: `image-reference-${index + 1}`,
          role: 'subject' as const,
        })),
        { assetId: 'video-reference', role: 'reference_video' },
      ],
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO),
        modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO,
      }),
    ).toThrow('at most 4 image references');
  });

  it.each([
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
  ])(
    'keeps a subject image out of the start frame when %s gets a reference video',
    (modelKey) => {
      const brief = videoGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'guided',
        intent: { objective: 'the player returns a lob' },
        mediaKind: 'video',
        output: { aspectRatio: '9:16', durationSeconds: 5 },
        references: [
          { assetId: 'character-sheet', role: 'subject' },
          { assetId: 'previs-clip', role: 'reference_video' },
        ],
        version: 1,
      });

      const result = compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(modelKey),
        modelKey,
      });

      expect(result.dispatch).not.toHaveProperty('start_image');
      expect(result.dispatch.reference_images).toEqual(['character-sheet']);
      expect(result.dispatch.reference_videos).toEqual(['previs-clip']);
    },
  );

  it('keeps an explicit first frame as the Kling 4.0 start image beside a reference video', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'the player returns a lob' },
      mediaKind: 'video',
      output: { aspectRatio: '9:16', durationSeconds: 5 },
      references: [
        { assetId: 'opening-frame', role: 'first_frame' },
        { assetId: 'character-sheet', role: 'subject' },
        { assetId: 'previs-clip', role: 'reference_video' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4),
      modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    });

    expect(result.dispatch.start_image).toBe('opening-frame');
    expect(result.dispatch.reference_images).toEqual(['character-sheet']);
    expect(result.dispatch.reference_videos).toEqual(['previs-clip']);
  });

  it('sends character references to Kling 4.0 as reference images, never as the start frame', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'the player returns a lob' },
      mediaKind: 'video',
      output: { aspectRatio: '9:16', durationSeconds: 5 },
      references: [
        { assetId: 'sheet-1', role: 'character' },
        { assetId: 'sheet-2', role: 'character' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4),
      modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    });

    expect(result.dispatch).not.toHaveProperty('start_image');
    expect(result.dispatch.reference_images).toEqual(['sheet-1', 'sheet-2']);
  });

  it('still gives a first-frame-only model its one character image as the first frame', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'waves hitting a cliff at dusk' },
      mediaKind: 'video',
      output: { aspectRatio: '16:9', durationSeconds: 8 },
      references: [{ assetId: 'sheet-1', role: 'character' }],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST),
      modelKey: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST,
    });

    expect(result.dispatch.image).toBe('sheet-1');
  });

  it('compiles only fal-published Gemini Omni Flash fields', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'a drummer performing under neon lights' },
      mediaKind: 'video',
      output: { aspectRatio: '9:16', durationSeconds: 2 },
      references: [
        { assetId: 'frame-1', role: 'first_frame' },
        { assetId: 'subject-1', role: 'subject' },
        { assetId: 'style-1', role: 'style' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH),
      modelKey: MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
      seed: 42,
    });

    expect(result.dispatch).toEqual({
      aspect_ratio: '9:16',
      duration: 3,
      image_url: 'frame-1',
      image_urls: ['subject-1', 'style-1'],
      prompt: 'a drummer performing under neon lights',
      resolution: '720p',
    });
    expect(result.evidence.output).toMatchObject({
      aspectRatio: '9:16',
      durationSeconds: 3,
      hasSeed: false,
    });
  });

  it('compiles a Gemini Omni Flash 1.2 resolution and rejects one fal does not list', () => {
    const compile = (resolution: string) =>
      compileRemainingVideoGenerationBrief({
        brief: videoGenerationBriefSchema.parse({
          constraints: [],
          fidelityMode: 'off',
          intent: { objective: 'a cinematic city flyover' },
          mediaKind: 'video',
          output: { resolution },
          version: 1,
        }),
        family: familyFor(MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH),
        modelKey: MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
      });

    expect(compile('1080p').dispatch).toMatchObject({ resolution: '1080p' });
    expect(() => compile('480p')).toThrow(GenerationBriefCompileError);
  });

  it('rejects more image references than Gemini Omni Flash publishes', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'a cinematic city flyover' },
      mediaKind: 'video',
      output: {},
      references: [
        { assetId: 'frame-1', role: 'first_frame' },
        { assetId: 'subject-1', role: 'subject' },
        { assetId: 'style-1', role: 'style' },
        { assetId: 'composition-1', role: 'composition' },
      ],
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH),
        modelKey: MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
      }),
    ).toThrow('at most 3 image references');
  });

  it('compiles a 45 second Kling 4.5 Preview draft with both frames', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'a man walks through frozen rain' },
      mediaKind: 'video',
      output: { aspectRatio: '16:9', durationSeconds: 45, resolution: '480p' },
      references: [
        { assetId: 'start-frame', role: 'first_frame' },
        { assetId: 'end-frame', role: 'last_frame' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.FAL_KLING_V4_5_PREVIEW),
      modelKey: MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
      seed: 42,
    });

    expect(result.dispatch).toEqual({
      aspect_ratio: '16:9',
      duration: 45,
      enable_safety_checker: true,
      end_image_url: 'end-frame',
      image_url: 'start-frame',
      prompt: 'a man walks through frozen rain',
      resolution: '480p',
    });
  });

  it('compiles MiniMax H3 Max first/last frames and provider defaults', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'an airship crossing a desert at sunset' },
      mediaKind: 'video',
      output: {
        aspectRatio: '21:9',
        durationSeconds: 15,
        resolution: '768P',
      },
      references: [
        { assetId: 'start-frame', role: 'first_frame' },
        { assetId: 'end-frame', role: 'last_frame' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.FAL_MINIMAX_H3_MAX),
      modelKey: MODEL_KEYS.FAL_MINIMAX_H3_MAX,
      seed: 42,
    });

    expect(result.dispatch).toEqual({
      aspect_ratio: '21:9',
      duration: 15,
      enable_safety_checker: true,
      end_image_url: 'end-frame',
      image_url: 'start-frame',
      prompt: 'an airship crossing a desert at sunset',
      prompt_expansion_mode: 'balanced',
      resolution: '768P',
      seed: 42,
    });
  });

  it('forwards MiniMax H3 Max 1080P from the published contract', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'an airship crossing a desert at sunset' },
      mediaKind: 'video',
      output: {
        aspectRatio: '16:9',
        durationSeconds: 8,
        resolution: '1080P',
      },
      references: [],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.FAL_MINIMAX_H3_MAX),
      modelKey: MODEL_KEYS.FAL_MINIMAX_H3_MAX,
    });

    expect(result.dispatch).toMatchObject({
      aspect_ratio: '16:9',
      duration: 8,
      prompt: 'an airship crossing a desert at sunset',
      resolution: '1080P',
    });
  });

  it('compiles HeyGen Video text-to-video within the 5000 character schema', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a presenter explains the product' },
      mediaKind: 'video',
      output: { aspectRatio: '9:16', durationSeconds: 2, resolution: '480p' },
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.HEYGEN_VIDEO),
      modelKey: MODEL_KEYS.HEYGEN_VIDEO,
    });

    expect(result.dispatch).toMatchObject({
      aspect_ratio: '9:16',
      duration: 5,
      prompt: 'a presenter explains the product',
      resolution: '480p',
    });
    expect(result.dispatch).not.toHaveProperty('image');
  });

  it('compiles Muse Video 2 with its first image and references', () => {
    const compileWith = (count: number) =>
      compileRemainingVideoGenerationBrief({
        brief: videoGenerationBriefSchema.parse({
          constraints: [],
          fidelityMode: 'guided',
          intent: { objective: 'a chef plates a dessert' },
          mediaKind: 'video',
          output: { aspectRatio: '9:16', durationSeconds: 30 },
          references: [
            { assetId: 'start', role: 'first_frame' },
            ...Array.from({ length: count - 1 }, (_, index) => ({
              assetId: `ref-${index}`,
              role: 'style' as const,
            })),
          ],
          version: 1,
        }),
        family: familyFor(MODEL_KEYS.FAL_META_MUSE_VIDEO_2),
        modelKey: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
      });

    expect(compileWith(2).dispatch).toEqual({
      aspect_ratio: '9:16',
      duration: 30,
      image: 'start',
      prompt: 'a chef plates a dessert',
      reference_images: ['ref-0'],
      resolution: '720p',
    });
    expect(() => compileWith(21)).toThrow('at most 20 image references');
  });

  it('compiles Seedance 2.6 frames or references, never both', () => {
    const compileWith = (
      references: Array<{
        assetId: string;
        role: 'first_frame' | 'last_frame' | 'style';
      }>,
    ) =>
      compileRemainingVideoGenerationBrief({
        brief: videoGenerationBriefSchema.parse({
          constraints: [],
          fidelityMode: 'guided',
          intent: { objective: 'a whale passes a train window' },
          mediaKind: 'video',
          output: { aspectRatio: '9:16', durationSeconds: 30 },
          references,
          version: 1,
        }),
        family: familyFor(MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6),
        modelKey: MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
      });
    const styles = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        assetId: `ref-${index}`,
        role: 'style' as const,
      }));

    expect(
      compileWith([
        { assetId: 'start', role: 'first_frame' },
        { assetId: 'end', role: 'last_frame' },
      ]).dispatch,
    ).toEqual({
      aspect_ratio: '9:16',
      duration: 30,
      end_image_url: 'end',
      image_url: 'start',
      prompt: 'a whale passes a train window',
      resolution: '720p',
    });

    const folded = compileWith([
      { assetId: 'start', role: 'first_frame' },
      ...styles(1),
    ]).dispatch;
    expect(folded).toMatchObject({ image_urls: ['start', 'ref-0'] });
    expect(folded).not.toHaveProperty('image_url');

    expect(() =>
      compileWith([
        { assetId: 'start', role: 'first_frame' },
        { assetId: 'end', role: 'last_frame' },
        ...styles(1),
      ]),
    ).toThrow('cannot combine first or last frames');
    expect(compileWith(styles(30)).dispatch.image_urls).toHaveLength(30);
    expect(() => compileWith(styles(31))).toThrow(
      'at most 30 image references',
    );
  });

  it('compiles Seedance 2.0 Mini images and clips as references only', () => {
    const compileWith = (
      references: Array<{
        assetId: string;
        role: 'first_frame' | 'last_frame' | 'reference_video' | 'style';
      }>,
    ) =>
      compileRemainingVideoGenerationBrief({
        brief: videoGenerationBriefSchema.parse({
          constraints: [],
          fidelityMode: 'strict',
          intent: { objective: 'follow the camera of @Video1' },
          mediaKind: 'video',
          output: { aspectRatio: '9:16', durationSeconds: 10 },
          references,
          version: 1,
        }),
        family: familyFor(MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_0_MINI),
        modelKey: MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_0_MINI,
      });

    expect(
      compileWith([
        { assetId: 'cast', role: 'first_frame' },
        { assetId: 'guide', role: 'reference_video' },
      ]).dispatch,
    ).toEqual({
      aspect_ratio: '9:16',
      duration: 10,
      image_urls: ['cast'],
      prompt: 'follow the camera of @Video1',
      resolution: '720p',
      video_urls: ['guide'],
    });
    expect(() => compileWith([])).toThrow(
      'requires at least one reference image or video',
    );
    expect(() =>
      compileWith([{ assetId: 'end', role: 'last_frame' }]),
    ).toThrow();
  });

  it('compiles Genjutsu motion transfer without aspect ratio or duration', () => {
    const family = familyFor(MODEL_KEYS.HIGGSFIELD_GENJUTSU);
    const profile = family.profiles.find(
      (item) => item.modelKey === MODEL_KEYS.HIGGSFIELD_GENJUTSU,
    );
    expect(profile?.aspectRatio.supported).toBe(false);
    expect(profile?.aspectRatios).toEqual([]);
    expect(profile?.duration.supported).toBe(false);

    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'keep the walk and replace the person' },
      mediaKind: 'video',
      output: { resolution: '720p' },
      references: [
        { assetId: 'face-1', role: 'first_frame' },
        { assetId: 'face-2', role: 'subject' },
        { assetId: 'clip-1', role: 'reference_video' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family,
      modelKey: MODEL_KEYS.HIGGSFIELD_GENJUTSU,
    });

    expect(result.dispatch).toEqual({
      image_url: 'face-1',
      image_urls: ['face-2'],
      prompt: 'keep the walk and replace the person',
      reference_video: 'clip-1',
      resolution: '720p',
    });
    expect(result.evidence.output).toEqual({
      hasSeed: false,
      resolution: '720p',
    });
    expect(result.evidence.appliedFields).not.toContain('output.aspectRatio');
    expect(result.evidence.appliedFields).not.toContain(
      'output.durationSeconds',
    );
  });

  it('rejects a requested Genjutsu aspect ratio or duration instead of dropping it', () => {
    const family = familyFor(MODEL_KEYS.HIGGSFIELD_GENJUTSU);
    const references = [
      { assetId: 'face-1', role: 'first_frame' as const },
      { assetId: 'clip-1', role: 'reference_video' as const },
    ];

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief: videoGenerationBriefSchema.parse({
          constraints: [],
          fidelityMode: 'guided',
          intent: { objective: 'keep the walk' },
          mediaKind: 'video',
          output: { aspectRatio: '9:16' },
          references,
          version: 1,
        }),
        family,
        modelKey: MODEL_KEYS.HIGGSFIELD_GENJUTSU,
      }),
    ).toThrow('does not support aspect ratio');

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief: videoGenerationBriefSchema.parse({
          constraints: [],
          fidelityMode: 'guided',
          intent: { objective: 'keep the walk' },
          mediaKind: 'video',
          output: { durationSeconds: 12 },
          references,
          version: 1,
        }),
        family,
        modelKey: MODEL_KEYS.HIGGSFIELD_GENJUTSU,
      }),
    ).toThrow('does not support duration');
  });

  it('rejects Genjutsu without a source video', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'replace the person' },
      mediaKind: 'video',
      output: {},
      references: [{ assetId: 'face-1', role: 'first_frame' }],
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.HIGGSFIELD_GENJUTSU),
        modelKey: MODEL_KEYS.HIGGSFIELD_GENJUTSU,
      }),
    ).toThrow('source video');
  });

  it('compiles Genjutsu object swap with the clip and reference stills', () => {
    const result = compileRemainingVideoGenerationBrief({
      brief: videoGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'guided',
        intent: { objective: 'swap the mug for the teapot' },
        mediaKind: 'video',
        output: { resolution: '1080p' },
        references: [
          { assetId: 'teapot-1', role: 'first_frame' },
          { assetId: 'clip-1', role: 'reference_video' },
        ],
        version: 1,
      }),
      family: familyFor(MODEL_KEYS.HIGGSFIELD_GENJUTSU_OBJECT_SWAP),
      modelKey: MODEL_KEYS.HIGGSFIELD_GENJUTSU_OBJECT_SWAP,
    });

    expect(result.dispatch).toEqual({
      image_url: 'teapot-1',
      prompt: 'swap the mug for the teapot',
      reference_video: 'clip-1',
      resolution: '1080p',
    });
  });

  it('compiles Genjutsu restyle with its preset and no character stills', () => {
    const presetId = 'c2143317-f28d-4c3c-a0b8-39bd547e08a7';
    const result = compileRemainingVideoGenerationBrief({
      brief: videoGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'guided',
        intent: { objective: 'keep the original movement' },
        mediaKind: 'video',
        output: { presetId },
        references: [{ assetId: 'clip-1', role: 'reference_video' }],
        version: 1,
      }),
      family: familyFor(MODEL_KEYS.HIGGSFIELD_GENJUTSU_RESTYLE),
      modelKey: MODEL_KEYS.HIGGSFIELD_GENJUTSU_RESTYLE,
    });

    expect(result.dispatch).toEqual({
      preset_id: presetId,
      prompt: 'keep the original movement',
      reference_video: 'clip-1',
      resolution: '720p',
    });
    expect(result.evidence.appliedFields).toContain('output.presetId');
  });

  it('rejects Genjutsu restyle without a preset instead of choosing a style', () => {
    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief: videoGenerationBriefSchema.parse({
          constraints: [],
          fidelityMode: 'guided',
          intent: { objective: 'keep the original movement' },
          mediaKind: 'video',
          output: {},
          references: [{ assetId: 'clip-1', role: 'reference_video' }],
          version: 1,
        }),
        family: familyFor(MODEL_KEYS.HIGGSFIELD_GENJUTSU_RESTYLE),
        modelKey: MODEL_KEYS.HIGGSFIELD_GENJUTSU_RESTYLE,
      }),
    ).toThrow('requires a style preset');
  });

  it('compiles Cinema Studio text-to-video with provider defaults', () => {
    const family = familyFor(MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO);
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'a slow dolly through a rainy neon street' },
      mediaKind: 'video',
      output: {},
      references: [],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family,
      modelKey: MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO,
    });

    expect(result.dispatch).toEqual({
      aspect_ratio: '16:9',
      duration: 5,
      prompt: 'a slow dolly through a rainy neon street',
      resolution: '720p',
    });
  });

  it('routes Cinema Studio references to image_urls and reference_video_urls', () => {
    const family = familyFor(MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO);
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'match the reference' },
      mediaKind: 'video',
      output: { aspectRatio: '21:9', durationSeconds: 30, resolution: '480p' },
      references: [
        { assetId: 'img-1', role: 'subject' },
        { assetId: 'img-2', role: 'character' },
        { assetId: 'clip-1', role: 'reference_video' },
        { assetId: 'clip-2', role: 'reference_video' },
        { assetId: 'clip-3', role: 'reference_video' },
        { assetId: 'clip-4', role: 'reference_video' },
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family,
      modelKey: MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO,
    });

    expect(result.dispatch).toEqual({
      aspect_ratio: '21:9',
      duration: 30,
      image_urls: ['img-1', 'img-2'],
      prompt: 'match the reference',
      reference_video_urls: ['clip-1', 'clip-2', 'clip-3', 'clip-4'],
      resolution: '480p',
    });
  });

  it('keeps the first picture on a model without a start-frame input', () => {
    const result = compileRemainingVideoGenerationBrief({
      brief: videoGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'guided',
        intent: { objective: 'a street' },
        mediaKind: 'video',
        output: {},
        references: [
          { assetId: 'main', role: 'first_frame' },
          { assetId: 'side', role: 'subject' },
        ],
        version: 1,
      }),
      family: familyFor(MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO),
      modelKey: MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO,
    });

    expect(result.dispatch).toMatchObject({ image_urls: ['main', 'side'] });
    expect(result.evidence.omittedSignals).toEqual([]);
  });

  it('matches the requested resolution to the catalog spelling in any case', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'a street' },
      mediaKind: 'video',
      output: { resolution: '480P' },
      references: [],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO),
      modelKey: MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO,
    });

    expect(result.dispatch).toMatchObject({ resolution: '480p' });
  });

  it.each([
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH, '720p', '1080p'],
    [MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED, '768p', '2K'],
  ])(
    'accepts the one size %s makes, sends no resolution, and refuses another',
    (modelKey, ownSize, otherSize) => {
      const compile = (resolution: string) =>
        compileRemainingVideoGenerationBrief({
          brief: videoGenerationBriefSchema.parse({
            constraints: [],
            fidelityMode: 'guided',
            intent: { objective: 'a street' },
            mediaKind: 'video',
            output: { aspectRatio: '16:9', durationSeconds: 5, resolution },
            references: [],
            version: 1,
          }),
          family: familyFor(modelKey),
          modelKey,
        });

      const { dispatch } = compile(ownSize);
      expect(dispatch.duration).toBe(5);
      expect(dispatch).not.toHaveProperty('resolution');
      expect(() => compile(otherSize)).toThrow(
        `does not support resolution "${otherSize}"`,
      );
    },
  );

  it('rejects an unsupported Cinema Studio resolution instead of dropping it', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'a street' },
      mediaKind: 'video',
      output: { resolution: '1080p' },
      references: [],
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO),
        modelKey: MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO,
      }),
    ).toThrow('does not support resolution');
  });

  it('rejects more than 10 Cinema Studio video references', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'a street' },
      mediaKind: 'video',
      output: {},
      references: Array.from({ length: 11 }, (_, index) => ({
        assetId: `clip-${index}`,
        role: 'reference_video' as const,
      })),
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO),
        modelKey: MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO,
      }),
    ).toThrow('at most 10 video references');
  });

  it('accepts the Cinema Studio maximum of 30 images plus 10 videos', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'a street' },
      mediaKind: 'video',
      output: {},
      references: [
        ...Array.from({ length: 30 }, (_, index) => ({
          assetId: `img-${index}`,
          role: 'subject' as const,
        })),
        ...Array.from({ length: 10 }, (_, index) => ({
          assetId: `clip-${index}`,
          role: 'reference_video' as const,
        })),
      ],
      version: 1,
    });

    const result = compileRemainingVideoGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO),
      modelKey: MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO,
    });

    expect(result.dispatch.image_urls).toHaveLength(30);
    expect(result.dispatch.reference_video_urls).toHaveLength(10);
  });

  it('rejects more than 30 Cinema Studio image references', () => {
    const brief = videoGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'guided',
      intent: { objective: 'a street' },
      mediaKind: 'video',
      output: {},
      references: Array.from({ length: 31 }, (_, index) => ({
        assetId: `img-${index}`,
        role: 'subject' as const,
      })),
      version: 1,
    });

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief,
        family: familyFor(MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO),
        modelKey: MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO,
      }),
    ).toThrow();
  });
});
