import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { ModelSelectionOptions } from '@api/services/router/interfaces/router.interfaces';
import { RouterService } from '@api/services/router/router.service';
import { ModelCategory } from '@genfeedai/contracts';
import {
  getModelCatalogForDeployment,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it } from 'vitest';

const HIGHSPEED = MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED;
const H3 = MODEL_KEYS.REPLICATE_MINIMAX_H3;
const WAN_3 = MODEL_KEYS.REPLICATE_ALIBABA_WAN_3;
const HAPPYWAN = MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN;
const SEEDANCE = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5;
const SPEECH = 'We built this in a week';

// Every case runs the real router over the seeded model catalog.
describe('Auto video defaults', () => {
  async function pick(
    request: Partial<ModelSelectionOptions>,
    unavailable: readonly string[] = [],
  ) {
    const models = getModelCatalogForDeployment(true)
      .filter(
        ({ category, isActive, key }) =>
          category === ModelCategory.VIDEO &&
          isActive &&
          !unavailable.includes(key),
      )
      .map((model) => ({
        ...model,
        id: model.key,
        isDeleted: false,
        organizationId: null,
      }));
    const router = new RouterService(
      createMockLogger(),
      {
        findAllActive: async ({ lifecycle }: { lifecycle?: string } = {}) =>
          models.filter((model) => !lifecycle || model.lifecycle === lifecycle),
        findBillablePricingProfile: async (key: string) =>
          billableProfile({ key }),
        findOne: async () => null,
      } as never,
      {
        resolveEnabledModelIds: async () => models.map(({ id }) => id),
      } as never,
    );
    const { resolution, selectedModel } = await router.selectModel({
      category: ModelCategory.VIDEO,
      organizationId: 'org-1',
      prompt: 'A founder walks through a market',
      ...request,
    });
    return { model: selectedModel, resolution };
  }

  it.each([undefined, 5, 8, 10, 15])(
    'starts a %s second video on H3 Highspeed, with or without speech',
    async (duration) => {
      const expected = { model: HIGHSPEED, resolution: undefined };
      expect(await pick({ duration })).toEqual(expected);
      expect(await pick({ duration, speech: SPEECH })).toEqual(expected);
      expect(await pick({ duration, prioritize: 'balanced' })).toEqual(
        expected,
      );
    },
  );

  it.each([
    [30, undefined, WAN_3],
    [30, SPEECH, SEEDANCE],
    [45, undefined, HAPPYWAN],
  ])(
    'makes a %s second video with speech "%s" at 720p',
    async (duration, speech, model) => {
      expect(await pick({ duration, speech })).toEqual({
        model,
        resolution: '720p',
      });
    },
  );

  it.each([
    ['2K', { duration: 8, resolution: '2K' }, H3],
    [
      '2K on a quick clip',
      { duration: 8, prompt: 'A quick teaser', resolution: '2K' },
      H3,
    ],
    ['1080p', { duration: 15, resolution: '1080p' }, WAN_3],
    [
      '1080p with speech',
      { duration: 15, resolution: '1080p', speech: SPEECH },
      MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
    ],
    ['720p for 30 seconds', { duration: 30, resolution: '720p' }, WAN_3],
  ])('picks a model that can render %s', async (_label, request, model) => {
    expect(await pick(request)).toEqual({ model, resolution: undefined });
  });

  it('keeps the resolution a person asked for on a longer video', async () => {
    const { model, resolution } = await pick({
      duration: 30,
      resolution: '1080p',
    });
    expect(model).not.toBe(HIGHSPEED);
    expect(resolution).toBeUndefined();
  });

  it.each([
    ['cost', MODEL_KEYS.REPLICATE_MINIMAX_H3_LITE],
    ['quality', SEEDANCE],
  ] as const)(
    'leaves the %s priority on its own model and resolution',
    async (prioritize, model) => {
      expect(await pick({ duration: 8, prioritize })).toEqual({
        model,
        resolution: undefined,
      });
      expect(
        (await pick({ duration: 30, prioritize })).resolution,
      ).toBeUndefined();
    },
  );

  it('falls back to the catalog default when a workspace has no Highspeed', async () => {
    expect(await pick({ duration: 8 }, [HIGHSPEED])).toEqual({
      model: H3,
      resolution: undefined,
    });
  });

  it('keeps the length when no 720p model reaches it', async () => {
    expect(await pick({ duration: 45 }, [HAPPYWAN])).toEqual({
      model: MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
      resolution: undefined,
    });
  });
});
