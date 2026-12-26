import { describe, expect, it } from 'vitest';
import { ModelCategory, ModelLifecycle, ModelProvider, PricingType } from '..';
import { CURATED_MEDIA_MODELS } from './curated-media-models.constant';
import { MODEL_KEYS } from './model-keys.constant';

const modelKeyValues = new Set(Object.values(MODEL_KEYS));

describe('CURATED_MEDIA_MODELS', () => {
  it.each([
    MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
    MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_1_5,
    MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2,
  ])('keeps historical metadata for %s without offering it', (key) => {
    expect(CURATED_MEDIA_MODELS.find((row) => row.key === key)).toMatchObject({
      isActive: false,
      isDefault: false,
      lifecycle: ModelLifecycle.RETIRED,
    });
  });
  it('uses unique registry keys that exist on MODEL_KEYS', () => {
    const keys = CURATED_MEDIA_MODELS.map((model) => model.key);

    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((key) => modelKeyValues.has(key))).toBe(true);
  });

  it('marks at most one default per category and always stores provider USD', () => {
    const defaultsByCategory = new Map<ModelCategory, number>();

    for (const model of CURATED_MEDIA_MODELS) {
      expect(model.providerCostUsd).toBeGreaterThan(0);
      expect(model.cost).toBeGreaterThan(0);

      if (
        'pricingType' in model &&
        model.pricingType === PricingType.PER_SECOND
      ) {
        expect('costPerUnit' in model ? model.costPerUnit : 0).toBeGreaterThan(
          0,
        );
      }

      if (model.isDefault) {
        defaultsByCategory.set(
          model.category,
          (defaultsByCategory.get(model.category) ?? 0) + 1,
        );
      }
    }

    for (const count of defaultsByCategory.values()) {
      expect(count).toBe(1);
    }
  });

  it('carries HeyGen Voice as a Recommended voice row priced per 1,000 characters at the list price', () => {
    const voice = CURATED_MEDIA_MODELS.find(
      (model) => model.key === MODEL_KEYS.HEYGEN_VOICE,
    );

    expect(voice).toMatchObject({
      category: ModelCategory.VOICE,
      isDefault: false,
      lifecycle: ModelLifecycle.RECOMMENDED,
      provider: ModelProvider.HEYGEN,
      // $30 per 1M characters is $0.03 per 1,000; 3.33x margin is 10 credits.
      providerCostUsd: 0.03,
    });
    expect(voice?.cost).toBe(10);
  });

  it('carries Avatar IV as the lower-cost avatar engine and Avatar V as the ultra option', () => {
    const avatarIv = CURATED_MEDIA_MODELS.find(
      (model) => model.key === MODEL_KEYS.HEYGEN_AVATAR_IV,
    );
    const avatarV = CURATED_MEDIA_MODELS.find(
      (model) => model.key === MODEL_KEYS.HEYGEN_AVATAR_V,
    );

    expect(avatarIv).toMatchObject({
      category: ModelCategory.AVATAR,
      isDefault: false,
      lifecycle: ModelLifecycle.RECOMMENDED,
      pricingType: PricingType.PER_SECOND,
      provider: ModelProvider.HEYGEN,
      // $0.0385/s photo avatar: 5 s at 3.33x is 65 credits, 13 per second.
      providerCostUsd: 0.0385,
    });
    expect(avatarIv?.cost).toBe(65);
    expect(avatarV).toMatchObject({
      category: ModelCategory.AVATAR,
      isDefault: false,
      lifecycle: ModelLifecycle.RECOMMENDED,
      pricingType: PricingType.PER_SECOND,
      provider: ModelProvider.HEYGEN,
      // $0.12/s: 5 s at 3.33x is 200 credits.
      providerCostUsd: 0.12,
    });
    expect(avatarV?.cost).toBe(200);
  });

  it('carries Avatar 6 and Turbo at the 1080p API rates', () => {
    const avatar6 = CURATED_MEDIA_MODELS.find(
      (model) => model.key === MODEL_KEYS.HEYGEN_AVATAR_6,
    );
    const turbo = CURATED_MEDIA_MODELS.find(
      (model) => model.key === MODEL_KEYS.HEYGEN_AVATAR_6_TURBO,
    );

    expect(avatar6).toMatchObject({
      category: ModelCategory.AVATAR,
      cost: 170,
      costPerUnit: 34,
      isDefault: false,
      lifecycle: ModelLifecycle.RECOMMENDED,
      pricingType: PricingType.PER_SECOND,
      provider: ModelProvider.HEYGEN,
      // $0.10/s: 5 s at 3.33x is 170 credits, 34 per second.
      providerCostUsd: 0.1,
    });
    expect(turbo).toMatchObject({
      category: ModelCategory.AVATAR,
      cost: 85,
      costPerUnit: 17,
      isDefault: true,
      lifecycle: ModelLifecycle.RECOMMENDED,
      pricingType: PricingType.PER_SECOND,
      provider: ModelProvider.HEYGEN,
      // $0.05/s: 5 s at 3.33x is 85 credits, 17 per second.
      providerCostUsd: 0.05,
    });
  });

  it('prices photo animation per second at the Avatar IV photo-avatar rate', () => {
    const photoAvatar = CURATED_MEDIA_MODELS.find(
      (model) => model.key === MODEL_KEYS.HEYGEN_AVATAR,
    );

    expect(photoAvatar).toMatchObject({
      category: ModelCategory.AVATAR,
      // $0.0385/s: 5 s at 3.33x is 65 credits, 13 per second.
      cost: 65,
      costPerUnit: 13,
      isDefault: false,
      pricingType: PricingType.PER_SECOND,
      provider: ModelProvider.HEYGEN,
      providerCostUsd: 0.0385,
    });
    expect(photoAvatar?.lifecycle).toBe(ModelLifecycle.AVAILABLE);
  });

  it('prices video translation per second at the verified HeyGen ceiling', () => {
    const translation = CURATED_MEDIA_MODELS.find(
      (model) => model.key === MODEL_KEYS.HEYGEN_VIDEO_TRANSLATION,
    );

    expect(translation).toMatchObject({
      category: ModelCategory.VIDEO_EDIT,
      // $0.0167/s: 5 s at 3.33x is 28 credits, 6 per second.
      cost: 28,
      costPerUnit: 6,
      isDefault: false,
      lifecycle: ModelLifecycle.AVAILABLE,
      pricingType: PricingType.PER_SECOND,
      provider: ModelProvider.HEYGEN,
      providerCostUsd: 0.0167,
    });
  });

  it.each([
    // $0.08 per 1,000 characters at 3.33x is 26.64, ceiled to 27 credits.
    [MODEL_KEYS.ELEVENLABS_V4, 0.08, 27, true],
    [MODEL_KEYS.ELEVENLABS_MULTILINGUAL_V2, 0.08, 27, false],
    // $0.04 per 1,000 characters at 3.33x is 13.32, ceiled to 14 credits.
    [MODEL_KEYS.ELEVENLABS_FLASH_V2_5, 0.04, 14, false],
    [MODEL_KEYS.ELEVENLABS_V4_TURBO, 0.04, 14, false],
  ])(
    'carries %s as a Recommended ElevenLabs voice row priced per 1,000 characters',
    (key, providerCostUsd, cost, isDefault) => {
      const voice = CURATED_MEDIA_MODELS.find((model) => model.key === key);

      expect(voice).toMatchObject({
        category: ModelCategory.VOICE,
        cost,
        isDefault,
        lifecycle: ModelLifecycle.RECOMMENDED,
        provider: ModelProvider.ELEVENLABS,
        providerCostUsd,
      });
    },
  );

  it.each([
    // $0.05 per second at 3.33x is 16.65, ceiled to 17 credits a second.
    [MODEL_KEYS.REPLICATE_SYNC_LIPSYNC_2, 0.05, 17, 85],
    // $0.083 per second at 3.33x is 27.639, ceiled to 28 credits a second.
    [MODEL_KEYS.REPLICATE_SYNC_LIPSYNC_2_PRO, 0.083, 28, 140],
  ])(
    'prices %s per output second so platform-key lip-sync can be held',
    (key, providerCostUsd, costPerUnit, cost) => {
      expect(
        CURATED_MEDIA_MODELS.find((model) => model.key === key),
      ).toMatchObject({
        category: ModelCategory.VIDEO_EDIT,
        cost,
        costPerUnit,
        pricingType: PricingType.PER_SECOND,
        provider: ModelProvider.REPLICATE,
        providerCostUsd,
      });
    },
  );

  it('lists the Topaz video upscaler so the registry seed keeps it active', () => {
    expect(
      CURATED_MEDIA_MODELS.find(
        (model) => model.key === MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
      ),
    ).toMatchObject({
      category: ModelCategory.VIDEO_UPSCALE,
      costPerUnit: 7,
      isDefault: false,
      pricingType: PricingType.PER_SECOND,
      provider: ModelProvider.REPLICATE,
      providerCostUsd: 0.0202,
    });
  });
});
