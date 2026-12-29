import type { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import {
  compileSubmittedAdPreset,
  resolveAdPresetBriefReferences,
  uncheckedAdDialogue,
} from '@api/collections/videos/services/ad-preset-submit.util';
import { MINIMAX_H3_MODEL_KEY } from '@genfeedai/contracts/api-types/contracts/video-generation-capability-profile.contract';
import {
  AD_PRESETS,
  adPresetId,
} from '@genfeedai/contracts/constants/ad-presets.constant';
import { describe, expect, it, vi } from 'vitest';

function fixture() {
  const preset = {
    ...AD_PRESETS[0],
    sections: AD_PRESETS[0].sections.map((section) =>
      section.key === 'lighting'
        ? { ...section, template: 'Operator-edited lighting.' }
        : section,
    ),
  };
  const ingredients = {
    findOne: vi.fn().mockResolvedValue({ metadata: { duration: 6.2 } }),
    prisma: {
      preset: {
        findFirst: vi.fn().mockResolvedValue({ config: { adPreset: preset } }),
      },
    },
  };
  const dto: CreateVideoDto = {
    references: ['person'],
    audioReferences: ['voice'],
    adPreset: {
      presetId: adPresetId(preset.key),
      params: {
        aspectRatio: '9:16',
        lensMm: 24,
        qualityLook: 'Phone selfie',
        dialogue: 'SYNTHETIC dialogue.\nKeep this exactly!',
        referenceRoles: [
          { token: '@Image1', role: 'person' },
          { token: '@Audio1', role: 'voiceover' },
        ],
      },
    },
  };
  const input = {
    dto,
    ingredients: ingredients as unknown as Parameters<
      typeof compileSubmittedAdPreset
    >[0]['ingredients'],
    organizationId: 'organization',
    brandId: 'brand',
    model: MINIMAX_H3_MODEL_KEY,
  };
  return { ingredients, input };
}

describe('ad preset submit', () => {
  it('loads persisted edits and trusted audio metadata; scopes catalog and audio access', async () => {
    const { ingredients, input } = fixture();
    const result = await compileSubmittedAdPreset(input);
    expect(result.text).toContain('Operator-edited lighting.');
    expect(result.text).toContain(input.dto.adPreset?.params.dialogue);
    expect(result).toMatchObject({
      duration: 7,
      width: 1080,
      height: 1920,
      harness: false,
      brandMode: 'raw',
      useTemplate: false,
    });
    expect(ingredients.prisma.preset.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isDeleted: false,
          isActive: true,
          OR: [
            {
              organizationId: 'organization',
              OR: [{ brandId: null }, { brandId: 'brand' }],
            },
            { organizationId: null, brandId: null },
          ],
        }),
      }),
    );
    expect(ingredients.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'organization',
        isDeleted: false,
        id: 'voice',
      }),
      expect.any(Array),
    );
  });
  it('rejects absent/inaccessible/inactive presets instead of falling back to seed data', async () => {
    const { ingredients, input } = fixture();
    ingredients.prisma.preset.findFirst.mockResolvedValue(null);
    await expect(compileSubmittedAdPreset(input)).rejects.toMatchObject({
      response: { code: 'INVALID_PRESET' },
    });
  });
  it('rejects unknown duration and shorter outer duration before dispatch preparation', async () => {
    const { ingredients, input } = fixture();
    input.dto = { ...input.dto, duration: 6 };
    await expect(compileSubmittedAdPreset(input)).rejects.toMatchObject({
      response: { code: 'DURATION_SHORTER_THAN_AUDIO' },
    });
    ingredients.findOne.mockResolvedValue(null);
    await expect(compileSubmittedAdPreset(input)).rejects.toMatchObject({
      response: { code: 'UNKNOWN_AUDIO_DURATION' },
    });
  });
  it('leaves ordinary video requests alone', async () => {
    const { input, ingredients } = fixture();
    const dto = {
      text: 'An ordinary video',
      references: ['start'],
      endFrame: 'end',
    };
    expect(await compileSubmittedAdPreset({ ...input, dto })).toBe(dto);
    expect(ingredients.prisma.preset.findFirst).not.toHaveBeenCalled();
  });
  it.each([
    { references: ['person', 'person'] },
    { audioReferences: ['voice', 'voice'] },
    { videoReferences: ['driver', 'driver'] },
    { audioReferences: ['person'] },
    { references: Array.from({ length: 10 }, (_, index) => `image-${index}`) },
  ])(
    'rejects duplicate or overflowing positional arrays before lookup',
    async (overrides) => {
      const { input, ingredients } = fixture();
      await expect(
        compileSubmittedAdPreset({
          ...input,
          dto: { ...input.dto, ...overrides },
        }),
      ).rejects.toMatchObject({
        response: { code: 'REFERENCE_ROLE_MISMATCH' },
      });
      expect(ingredients.prisma.preset.findFirst).not.toHaveBeenCalled();
    },
  );
  it.each([{ endFrame: 'end' }, { maskId: 'mask' }, { editMask: 'mask' }])(
    'rejects dedicated frames or masks for presets before lookup',
    async (overrides) => {
      const { input, ingredients } = fixture();
      await expect(
        compileSubmittedAdPreset({
          ...input,
          dto: { ...input.dto, ...overrides },
        }),
      ).rejects.toMatchObject({
        response: { code: 'UNSUPPORTED_REFERENCE_ROLE' },
      });
      expect(ingredients.prisma.preset.findFirst).not.toHaveBeenCalled();
    },
  );
});

describe('the script kept for a check by hand', () => {
  const adPreset = (dialogue: string) => ({
    params: {
      aspectRatio: '9:16',
      dialogue,
      lensMm: 24,
      qualityLook: 'Phone selfie',
      referenceRoles: [],
    },
    presetId: 'ad-ugc-selfie',
  });

  it.each([
    ['locked audio and a script', ['audio-1'], adPreset('Try this.'), true],
    ['no audio reference', [], adPreset('Try this.'), false],
    ['a blank script', ['audio-1'], adPreset('   '), false],
    ['no ad preset', ['audio-1'], undefined, false],
  ])(
    'keeps the script only with %s',
    (_name, audioReferences, preset, isKept) => {
      expect(
        uncheckedAdDialogue({ adPreset: preset, audioReferences }),
      ).toEqual(
        isKept
          ? {
              reasonCode: 'not_requested',
              script: 'Try this.',
              status: 'not_checked',
            }
          : undefined,
      );
    },
  );

  it('accepts a preset without audio that leaves the dialogue out', () => {
    const { params, presetId } = adPreset('');
    const { dialogue: _dialogue, ...withoutDialogue } = params;
    expect(
      uncheckedAdDialogue({
        adPreset: { params: withoutDialogue, presetId } as never,
        audioReferences: [],
      }),
    ).toBeUndefined();
  });

  it('keeps the script verbatim', () => {
    expect(
      uncheckedAdDialogue({
        adPreset: adPreset('  Try this.\nKeep "every" word  '),
        audioReferences: ['audio-1'],
      }),
    ).toEqual({
      reasonCode: 'not_requested',
      script: '  Try this.\nKeep "every" word  ',
      status: 'not_checked',
    });
  });
});

describe('resolveAdPresetBriefReferences', () => {
  it('turns identity references into character references so none becomes a start frame', () => {
    expect(
      resolveAdPresetBriefReferences({
        createVideoDto: { referenceUse: 'identity' },
        referenceIds: ['sheet-1', 'sheet-2'],
      }),
    ).toEqual([
      { assetId: 'sheet-1', role: 'character' },
      { assetId: 'sheet-2', role: 'character' },
    ]);
  });

  it('leaves the default start-frame behaviour alone', () => {
    expect(
      resolveAdPresetBriefReferences({
        createVideoDto: {},
        referenceIds: ['frame-1'],
      }),
    ).toBeUndefined();
    expect(
      resolveAdPresetBriefReferences({
        createVideoDto: { referenceUse: 'start_frame' },
        referenceIds: ['frame-1'],
      }),
    ).toBeUndefined();
  });
});
