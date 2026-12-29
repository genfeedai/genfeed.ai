import { describe, expect, it } from 'vitest';
import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  PricingType,
  QualityTier,
  SpeedTier,
} from '..';
import {
  AGENT_CHAT_CAPABILITY,
  AGENT_CHAT_MODEL_KEYS,
  AGENT_CHAT_MODELS,
  DEFAULT_AGENT_CHAT_MODEL_KEY,
  LLM_DEFAULTS,
  RETIRED_AGENT_CHAT_MODEL_KEYS,
} from './agent-chat-models.constant';
import {
  BRAND_DETECTION_CAPABILITY,
  BRAND_OCR_CAPABILITY,
  BRAND_VISION_DETECT_MODEL_KEY,
  BRAND_VISION_OCR_MODEL_KEY,
} from './brand-vision-models.constant';
import {
  LOWEST_COST_AGENT_CHAT_MODEL_KEY,
  LOWEST_COST_IMAGE_MODEL_KEY,
  LOWEST_COST_VIDEO_MODEL_KEY,
} from './lowest-cost-models.constant';
import { MODEL_OUTPUT_CAPABILITIES } from './model-capabilities.constant';
import {
  getModelCatalogForDeployment,
  POST_ENHANCEMENT_CREDITS,
  UNIFIED_MODEL_CATALOG,
} from './model-catalog.constant';
import { MODEL_KEYS } from './model-keys.constant';
import { MODEL_PROVIDER_ASSOCIATIONS } from './model-provider-offers.constant';

const agentRows = UNIFIED_MODEL_CATALOG.filter((entry) =>
  entry.capabilities?.includes(AGENT_CHAT_CAPABILITY),
);

describe('UNIFIED_MODEL_CATALOG', () => {
  it('offers the existing Replicate Kling 4.5 key under the fal catalog entry', () => {
    const modelKey = MODEL_KEYS.FAL_KLING_V4_5_PREVIEW;
    const executionModelKey = 'kwaivgi/kling-v4.5-preview';
    expect(MODEL_PROVIDER_ASSOCIATIONS).toContainEqual({
      modelKey,
      executionModelKey,
      provider: 'replicate',
      endpoint: executionModelKey,
    });
    expect(
      UNIFIED_MODEL_CATALOG.filter((row) =>
        [modelKey, executionModelKey].includes(row.key),
      ).map((row) => row.key),
    ).toEqual([modelKey]);
  });

  it('includes media and agent chat models with unique keys', () => {
    expect(UNIFIED_MODEL_CATALOG.length).toBeGreaterThan(50);

    const keys = UNIFIED_MODEL_CATALOG.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('includes image, video and text categories for settings filters', () => {
    const categories = new Set(
      UNIFIED_MODEL_CATALOG.map((entry) => entry.category),
    );

    expect(categories.has(ModelCategory.IMAGE)).toBe(true);
    expect(categories.has(ModelCategory.VIDEO)).toBe(true);
    expect(categories.has(ModelCategory.TEXT)).toBe(true);
  });

  it('seeds every agent chat row as TEXT', () => {
    expect(agentRows.length).toBeGreaterThanOrEqual(AGENT_CHAT_MODELS.length);
    expect(
      agentRows.every((entry) => entry.category === ModelCategory.TEXT),
    ).toBe(true);
  });

  it('activates exactly the agent chat models', () => {
    const activeAgentKeys = agentRows
      .filter((entry) => entry.isActive)
      .map((entry) => entry.key)
      .sort();

    expect(activeAgentKeys).toEqual(
      AGENT_CHAT_MODELS.map((model) => model.key).sort(),
    );
  });

  it('prices the product-text fallback without offering it as agent chat', () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.OPENROUTER_GOOGLE_GEMINI_3_8_FLASH,
    );

    // 10k prompt + 2k completion at $0.75 / $3.75 per 1M, × 2.0 / $0.01 = 3.
    expect(row).toMatchObject({
      category: ModelCategory.TEXT,
      cost: 3,
      inputCostPerMillionTokens: 0.75,
      isActive: true,
      isDefault: false,
      isPublic: false,
      lifecycle: ModelLifecycle.AVAILABLE,
      outputCostPerMillionTokens: 3.75,
      pricingType: PricingType.FLAT,
      provider: ModelProvider.OPENROUTER,
    });
    // The composer shows this figure for AI Rewrite, so it must be the row's cost.
    expect(row?.cost).toBe(POST_ENHANCEMENT_CREDITS);
    expect(row?.capabilities ?? []).not.toContain(AGENT_CHAT_CAPABILITY);
    expect(agentRows.some((entry) => entry.key === row?.key)).toBe(false);
  });

  it('prices the content writing model without offering it as agent chat', () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === LLM_DEFAULTS.contentWriting,
    );

    expect(LLM_DEFAULTS.contentWriting).toBe('google/gemini-4-neon');
    expect(row).toMatchObject({
      category: ModelCategory.TEXT,
      inputCostPerMillionTokens: 3,
      isActive: true,
      isDefault: false,
      isPublic: false,
      lifecycle: ModelLifecycle.AVAILABLE,
      outputCostPerMillionTokens: 15,
      provider: ModelProvider.OPENROUTER,
    });
    expect(row?.capabilities ?? []).not.toContain(AGENT_CHAT_CAPABILITY);
    expect(agentRows.some((entry) => entry.key === row?.key)).toBe(false);
  });

  it.each(['local/qwen-32b', 'local/mistral-small'])(
    'keeps a retired row for the former %s chat model',
    (key) => {
      const row = UNIFIED_MODEL_CATALOG.find((entry) => entry.key === key);

      expect(row).toMatchObject({
        isActive: false,
        isPublic: false,
        lifecycle: ModelLifecycle.RETIRED,
        provider: ModelProvider.OPENROUTER,
      });
    },
  );

  it('marks a single default agent chat model', () => {
    const defaults = agentRows.filter((entry) => entry.isDefault);

    expect(defaults).toHaveLength(1);
    expect(defaults[0]?.key).toBe(DEFAULT_AGENT_CHAT_MODEL_KEY);
    expect(defaults[0]?.isActive).toBe(true);
  });

  // A retired key that is also registered as a live media capability wins the
  // catalog dedup and silently suppresses its own legacy row — the key then
  // reads as an active, billable model. Assert at the registration so the
  // failure names the stale entry rather than the missing row.
  it('never registers a retired chat key as a live media capability', () => {
    for (const key of RETIRED_AGENT_CHAT_MODEL_KEYS) {
      expect(MODEL_OUTPUT_CAPABILITIES).not.toHaveProperty(key);
    }
  });

  it('seeds retired chat keys as inactive Retired rows with no successor', () => {
    for (const key of RETIRED_AGENT_CHAT_MODEL_KEYS) {
      const row = UNIFIED_MODEL_CATALOG.find((entry) => entry.key === key);

      expect(row).toBeDefined();
      expect(row?.isActive).toBe(false);
      expect(row?.lifecycle).toBe(ModelLifecycle.RETIRED);
      expect(row).not.toHaveProperty('succeededBy');
      // A stale binding must never bill at zero by accident.
      expect(row?.cost).toBeGreaterThan(0);
    }
  });

  // A zero-cost active row is either a model the provider genuinely gives away
  // or a row whose price we forgot to curate — and the two are indistinguishable
  // from `cost` alone. `isFree` is the deliberate marker, so an unpriced row
  // still fails here instead of quietly handing out free rounds.
  it('never activates a row without a price unless it is marked free', () => {
    const unpricedActiveRows = UNIFIED_MODEL_CATALOG.filter(
      (entry) => entry.isActive && entry.cost <= 0 && !entry.isFree,
    );

    expect(unpricedActiveRows).toEqual([]);
  });

  it('seeds the retired Nemotron route inactive with a paid cost', () => {
    const retiredRow = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === AGENT_CHAT_MODEL_KEYS.NEMOTRON_3_ULTRA_FREE,
    );

    expect(retiredRow).toMatchObject({
      isActive: false,
      lifecycle: ModelLifecycle.RETIRED,
    });
    expect(retiredRow?.cost).toBeGreaterThan(0);
  });

  // Only a $0-constrained route may carry the marker. Anything else wearing it
  // would be an under-bill wearing the exemption that exists to prevent one.
  it('marks no priced row free', () => {
    const mispricedFreeRows = UNIFIED_MODEL_CATALOG.filter(
      (entry) => entry.isFree && entry.cost > 0,
    );

    expect(mispricedFreeRows).toEqual([]);
  });

  it('states hasAudioToggle false for grok-imagine-video so the sync clears a stored true', () => {
    // The catalog sync skips a field the entry omits; the production row was
    // seeded with true, and an omitted flag left it there, which made the
    // model's resolution rates impossible to approve.
    const entry = getModelCatalogForDeployment(true).find(
      (candidate) =>
        candidate.key === MODEL_KEYS.REPLICATE_XAI_GROK_IMAGINE_VIDEO,
    );

    expect(entry?.hasAudioToggle).toBe(false);
  });

  it('keeps FLUX.1 Schnell explicit-only in production and enables it for development', () => {
    const key = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL;
    expect(
      getModelCatalogForDeployment(true).find((entry) => entry.key === key),
    ).toMatchObject({
      isActive: true,
      isPublic: true,
      isDefault: false,
      isHighlighted: false,
      lifecycle: ModelLifecycle.LEGACY,
    });
    expect(
      getModelCatalogForDeployment(false).find((entry) => entry.key === key),
    ).toMatchObject({
      isActive: true,
      isDefault: true,
      lifecycle: ModelLifecycle.RECOMMENDED,
    });
  });

  it.each([
    MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_1_1_PRO,
    MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_KONTEXT_PRO,
    MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_KONTEXT_MAX,
    MODEL_KEYS.FAL_FLUX_SCHNELL,
    MODEL_KEYS.FAL_FLUX_DEV,
    MODEL_KEYS.FAL_FLUX_PRO,
  ])('seeds previous-generation FLUX endpoint %s as legacy', (key) => {
    expect(
      UNIFIED_MODEL_CATALOG.find((entry) => entry.key === key)?.lifecycle,
    ).toBe(ModelLifecycle.LEGACY);
  });

  it.each([
    MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
    MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_1_5,
    MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2,
    MODEL_KEYS.FAL_GPT_IMAGE_2,
  ])('keeps %s only for historical records', (key) => {
    for (const production of [true, false]) {
      expect(
        getModelCatalogForDeployment(production).find((row) => row.key === key),
      ).toMatchObject({
        isActive: false,
        isDefault: false,
        isHighlighted: false,
        isPublic: false,
        lifecycle: ModelLifecycle.RETIRED,
      });
    }
    expect(
      MODEL_PROVIDER_ASSOCIATIONS.flatMap((route) => [
        route.modelKey,
        route.executionModelKey,
      ]),
    ).not.toContain(key);
  });

  it('activates GPT Image 2.5 Flare and Sunburst as curated Replicate image rows', () => {
    const flare = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_FLARE,
    );
    const sunburst = UNIFIED_MODEL_CATALOG.find(
      (entry) =>
        entry.key === MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_SUNBURST,
    );

    expect(flare).toMatchObject({
      isActive: true,
      isHighlighted: true,
      label: 'GPT Image 2.5 Flare',
      maxOutputs: 10,
      maxReferences: 16,
      provider: ModelProvider.REPLICATE,
      providerCostUsd: 0.211,
    });
    expect(sunburst).toMatchObject({
      isActive: true,
      isHighlighted: true,
      label: 'GPT Image 2.5 Sunburst',
      maxOutputs: 10,
      maxReferences: 16,
      provider: ModelProvider.REPLICATE,
      providerCostUsd: 0.211,
    });
    expect(flare?.aspectRatios).toEqual([
      '1:1',
      '3:2',
      '2:3',
      '4:3',
      '3:4',
      '16:9',
      '9:16',
    ]);
  });

  it('assigns quality and speed tiers on every curated media row', () => {
    const curatedMedia = UNIFIED_MODEL_CATALOG.filter(
      (entry) =>
        entry.cost > 0 &&
        entry.category !== ModelCategory.TEXT &&
        entry.category !== ModelCategory.EMBEDDING,
    );

    expect(curatedMedia.length).toBeGreaterThan(0);
    for (const entry of curatedMedia) {
      expect(entry.costTier, entry.key).toBeDefined();
      expect(Object.values(QualityTier), entry.key).toContain(
        entry.qualityTier,
      );
      expect(Object.values(SpeedTier), entry.key).toContain(entry.speedTier);
    }
  });

  it('seeds an ultra-tier recommended candidate per curated media category', () => {
    const recommendedUltra = UNIFIED_MODEL_CATALOG.filter(
      (entry) =>
        entry.lifecycle === ModelLifecycle.RECOMMENDED &&
        entry.qualityTier === QualityTier.ULTRA,
    );

    expect(recommendedUltra.map((entry) => entry.key).sort()).toEqual(
      [
        MODEL_KEYS.ELEVENLABS_V4,
        MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
        MODEL_KEYS.FAL_GPT_IMAGE_2_6_SUNBURST,
        MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
        MODEL_KEYS.FAL_LYRIA3_PRO,
        MODEL_KEYS.HEYGEN_AVATAR_6,
        MODEL_KEYS.HEYGEN_AVATAR_V,
        MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
        MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5,
      ].sort(),
    );
  });

  it('keeps Kling 4.0 and Flash priced and available outside automatic routing', () => {
    const rows = [
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
    ].map((key) => UNIFIED_MODEL_CATALOG.find((entry) => entry.key === key));

    for (const row of rows) {
      expect(row).toMatchObject({
        category: ModelCategory.VIDEO,
        isActive: true,
        isPublic: true,
        isHighlighted: false,
        lifecycle: ModelLifecycle.AVAILABLE,
        pricingType: PricingType.PER_SECOND,
      });
      expect(row?.cost).toBeGreaterThan(0);
      expect(row?.providerCostUsd).toBeGreaterThan(0);
    }
    expect(rows[1]?.providerCostUsd).toBe(0.094);
  });

  it('seeds HappyWan active, public and priced with 45s and 50 references', () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
    );

    expect(row).toMatchObject({
      category: ModelCategory.VIDEO,
      isActive: true,
      isPublic: true,
      pricingType: PricingType.PER_SECOND,
      providerCostUsd: 0.2,
    });
    expect(row?.cost).toBeGreaterThan(0);
  });

  it('seeds Lyria 3 Pro as the only active music model and the music default', () => {
    const music = UNIFIED_MODEL_CATALOG.filter(
      (entry) => entry.category === ModelCategory.MUSIC,
    );
    const activeKeys = music
      .filter((entry) => entry.isActive)
      .map((entry) => entry.key);
    const defaults = music.filter((entry) => entry.isDefault);

    expect(activeKeys).toEqual([MODEL_KEYS.FAL_LYRIA3_PRO]);
    expect(defaults.map((entry) => entry.key)).toEqual([
      MODEL_KEYS.FAL_LYRIA3_PRO,
    ]);
  });

  it('seeds MusicGen as an inactive legacy row', () => {
    const musicgen = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.REPLICATE_META_MUSICGEN,
    );

    expect(musicgen?.isActive).toBe(false);
    expect(musicgen?.lifecycle).toBe(ModelLifecycle.LEGACY);
  });

  it('honours a curated row that opts out of being seeded active', () => {
    const elevenMusic = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
    );

    expect(elevenMusic?.isActive).toBe(false);
    expect(elevenMusic?.lifecycle).not.toBe(ModelLifecycle.RECOMMENDED);
  });

  it('lists Nano Banana 3 on Replicate at the 1K price without making it the default', () => {
    const nanoBanana3 = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === 'google/nano-banana-3',
    );

    expect(nanoBanana3?.category).toBe(ModelCategory.IMAGE);
    expect(nanoBanana3?.provider).toBe(ModelProvider.REPLICATE);
    expect(nanoBanana3?.providerCostUsd).toBe(0.0336);
    expect(nanoBanana3?.isDefault).toBe(false);
  });

  it('seeds Nano Banana 2.1 as the cloud image default', () => {
    const imageDefaults = UNIFIED_MODEL_CATALOG.filter(
      (entry) => entry.category === ModelCategory.IMAGE && entry.isDefault,
    );

    expect(imageDefaults).toHaveLength(1);
    expect(imageDefaults[0]?.key).toBe('google/nano-banana-2.1');
    expect(imageDefaults[0]?.isActive).toBe(true);
    expect(imageDefaults[0]?.provider).toBe(ModelProvider.REPLICATE);
    expect(imageDefaults[0]?.providerCostUsd).toBe(0.0336);
  });

  it('seeds MiniMax H3 as the cloud video default with provider USD for live margin', () => {
    const videoDefaults = UNIFIED_MODEL_CATALOG.filter(
      (entry) => entry.category === ModelCategory.VIDEO && entry.isDefault,
    );

    expect(videoDefaults).toHaveLength(1);
    expect(videoDefaults[0]?.key).toBe('minimax/h3');
    expect(videoDefaults[0]?.isActive).toBe(true);
    expect(videoDefaults[0]?.pricingType).toBe('per-second');
    // Bill time multiplies this USD/s by duration then applyMargin(admin).
    expect(videoDefaults[0]?.providerCostUsd).toBe(0.13);
  });

  it('keeps FLUX.3, Ideogram editing, the sketch model, Hailuo Fast and Wan I2V priced and active', () => {
    const flux3 = UNIFIED_MODEL_CATALOG.find(
      (entry) =>
        entry.key === MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
    );
    const flux3Edit = UNIFIED_MODEL_CATALOG.find(
      (entry) =>
        entry.key === MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT,
    );
    const ideogram = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5,
    );
    const klein = UNIFIED_MODEL_CATALOG.find(
      (entry) =>
        entry.key === MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B,
    );
    const hailuoFast = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
    );
    const wanI2v = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_2_I2V_FAST,
    );
    const imageEditDefaults = UNIFIED_MODEL_CATALOG.filter(
      (entry) => entry.category === ModelCategory.IMAGE_EDIT && entry.isDefault,
    );

    expect(flux3).toMatchObject({
      category: ModelCategory.IMAGE,
      isActive: true,
      isDefault: false,
      isPublic: true,
      label: 'FLUX.3',
      providerCostUsd: 0.048,
    });
    expect(flux3Edit).toMatchObject({
      category: ModelCategory.IMAGE_EDIT,
      isActive: true,
      isDefault: true,
      isPublic: true,
      label: 'FLUX.3 Edit',
      providerCostUsd: 0.048,
    });
    expect(ideogram).toMatchObject({
      category: ModelCategory.IMAGE_EDIT,
      isActive: true,
      isDefault: false,
      isPublic: true,
      label: 'Ideogram 4.5',
      providerCostUsd: 0.06,
    });
    expect(imageEditDefaults.map((entry) => entry.key)).toEqual([
      MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT,
    ]);
    expect(klein).toMatchObject({
      category: ModelCategory.IMAGE,
      isActive: true,
      isPublic: true,
      cost: 2,
      pricingType: PricingType.PER_MEGAPIXEL,
      providerCostUsd: 0.001,
    });
    expect(hailuoFast).toMatchObject({
      category: ModelCategory.VIDEO,
      isActive: true,
      isPublic: true,
      lifecycle: ModelLifecycle.LEGACY,
      pricingType: PricingType.FLAT,
      providerCostUsd: 0.19,
    });
    expect(wanI2v).toMatchObject({
      category: ModelCategory.VIDEO,
      isActive: true,
      isPublic: true,
      label: 'Wan 2.2 I2V Fast',
      pricingType: PricingType.FLAT,
      providerCostUsd: 0.11,
    });
  });

  it('activates Gemini Omni Flash through the collision-safe fal partner key', () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
    );

    expect(row).toMatchObject({
      aspectRatios: ['16:9', '9:16'],
      defaultDuration: 8,
      durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      endpoint: 'google/gemini-omni-flash/v1.2/text-to-video',
      hasResolutionOptions: true,
      isActive: true,
      key: 'fal/google/gemini-omni-flash',
      label: 'Gemini Omni Flash 1.2',
      maxReferences: 3,
      pricingType: 'per-second',
      provider: ModelProvider.FAL,
      providerCostUsd: 0.0819,
    });
    expect(row).not.toHaveProperty('hasEndFrame');
  });

  it.each([
    {
      expected: {
        draftModelKeys: [
          MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_LITE,
          MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST,
        ],
      },
      key: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
    },
    {
      expected: { draftModelKeys: [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_FAST] },
      key: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3,
    },
    {
      expected: {
        hasNativeExtend: true,
        hasVideoReferences: true,
        maxReferences: 30,
        maxVideoReferences: 10,
      },
      key: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    },
  ])('seeds the video routing capabilities of $key', ({ key, expected }) => {
    expect(
      UNIFIED_MODEL_CATALOG.find((entry) => entry.key === key),
    ).toMatchObject(expected);
  });

  it('activates MiniMax H3 Max Director with per-second list price and session minimum', () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.FAL_MINIMAX_H3_MAX_DIRECTOR,
    );

    expect(row).toMatchObject({
      defaultDuration: 900,
      durations: [60, 120, 180, 300, 600, 900],
      endpoint: 'minimax/h3-max/director',
      hasResolutionOptions: true,
      isActive: true,
      key: 'fal/minimax/h3-max/director',
      label: 'H3 Max Director',
      minCost: 1599,
      pricingType: 'per-second',
      provider: ModelProvider.FAL,
      providerCostUsd: 0.08,
    });
    expect(row?.costPerUnit).toBe(27);
  });

  it('activates Kling 4.5 Preview with its exact fal endpoint and list price', () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
    );

    expect(row).toMatchObject({
      defaultDuration: 10,
      endpoint: 'kling/v4.5-preview/text-to-video',
      hasEndFrame: true,
      hasResolutionOptions: true,
      isActive: true,
      key: 'fal/kling/v4.5-preview/text-to-video',
      label: 'Kling 4.5 Preview',
      pricingType: 'per-second',
      provider: ModelProvider.FAL,
      providerCostUsd: 0.197,
    });
    expect(row?.durations?.at(0)).toBe(3);
    expect(row?.durations?.at(-1)).toBe(45);
  });

  it('activates Muse Video 2 with its exact fal endpoint and price', () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
    );

    expect(row).toMatchObject({
      defaultDuration: 5,
      endpoint: 'meta/muse-video-2/text-to-video',
      hasNativeExtend: true,
      hasVideoReferences: true,
      isActive: true,
      isDefault: false,
      key: 'fal/meta/muse-video-2/text-to-video',
      label: 'Muse Video 2',
      maxVideoReferences: 5,
      pricingType: 'per-second',
      provider: ModelProvider.FAL,
      providerCostUsd: 0.08,
    });
    expect(row?.durations?.at(0)).toBe(4);
    expect(row?.durations?.at(-1)).toBe(30);
  });

  it('activates Seedance 2.6 with its exact fal endpoint and price', () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
    );

    expect(row).toMatchObject({
      cost: 843,
      costPerUnit: 169,
      defaultDuration: 5,
      endpoint: 'bytedance/seedance-2.6/text-to-video',
      hasEndFrame: true,
      isActive: true,
      isDefault: false,
      key: 'fal/bytedance/seedance-2.6/text-to-video',
      label: 'Seedance 2.6',
      maxReferences: 30,
      minCost: 674,
      pricingType: 'per-second',
      provider: ModelProvider.FAL,
      providerCostUsd: 0.50544,
    });
    expect(row?.durations?.at(0)).toBe(4);
    expect(row?.durations?.at(-1)).toBe(30);
  });

  it('activates MiniMax H3 Max with its exact fal endpoint and list price', () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.FAL_MINIMAX_H3_MAX,
    );

    expect(row).toMatchObject({
      defaultDuration: 5,
      endpoint: 'minimax/h3-max/text-to-video',
      hasEndFrame: true,
      hasResolutionOptions: true,
      isActive: true,
      key: 'fal/minimax/h3-max/text-to-video',
      label: 'MiniMax H3 Max',
      pricingType: 'per-second',
      provider: ModelProvider.FAL,
      providerCostUsd: 0.08,
    });
  });

  it('lists P-Video 2 Pro as an active, public Replicate row priced at the speed mode', () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2_PRO,
    );

    expect(row).toMatchObject({
      cost: 59,
      defaultDuration: 5,
      durations: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasResolutionOptions: true,
      isActive: true,
      isDefault: false,
      isPublic: true,
      label: 'P-Video 2 Pro',
      pricingType: 'per-second',
      provider: ModelProvider.REPLICATE,
      providerCostUsd: 0.035,
    });
  });

  it('lists HeyGen Video 1 on fal as an active, public draft tier at the fal list price', () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.FAL_HEYGEN_VIDEO,
    );

    expect(row).toMatchObject({
      cost: 34,
      defaultDuration: 5,
      endpoint: 'heygen/heygen-video/text-to-video',
      hasResolutionOptions: true,
      isActive: true,
      isDefault: false,
      isPublic: true,
      label: 'HeyGen Video 1',
      pricingType: 'per-second',
      provider: ModelProvider.FAL,
      providerCostUsd: 0.02,
    });
  });

  it('promotes lowest-cost image, video, and chat defaults off cloud production', () => {
    const catalog = getModelCatalogForDeployment(false);
    const imageDefaults = catalog.filter(
      (entry) => entry.category === ModelCategory.IMAGE && entry.isDefault,
    );
    const videoDefaults = catalog.filter(
      (entry) => entry.category === ModelCategory.VIDEO && entry.isDefault,
    );
    const chatDefaults = catalog.filter(
      (entry) =>
        entry.capabilities?.includes(AGENT_CHAT_CAPABILITY) && entry.isDefault,
    );

    expect(imageDefaults).toHaveLength(1);
    expect(imageDefaults[0]?.key).toBe(LOWEST_COST_IMAGE_MODEL_KEY);
    expect(imageDefaults[0]?.isActive).toBe(true);
    expect(imageDefaults[0]?.providerCostUsd).toBe(0.003);

    expect(videoDefaults).toHaveLength(1);
    expect(videoDefaults[0]?.key).toBe(LOWEST_COST_VIDEO_MODEL_KEY);
    expect(videoDefaults[0]?.isActive).toBe(true);
    expect(videoDefaults[0]?.providerCostUsd).toBe(0.02);

    expect(chatDefaults).toHaveLength(1);
    expect(chatDefaults[0]?.key).toBe(LOWEST_COST_AGENT_CHAT_MODEL_KEY);
    expect(chatDefaults[0]?.isActive).toBe(true);
  });

  it('keeps cloud quality defaults when isCloudQualityDefaultsEnabled is true', () => {
    expect(getModelCatalogForDeployment(true)).toBe(UNIFIED_MODEL_CATALOG);
  });

  it('seeds HeyGen Video and Genjutsu inactive at zero cost on their own providers', () => {
    const heygen = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.HEYGEN_VIDEO,
    );
    const genjutsu = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.HIGGSFIELD_GENJUTSU,
    );
    const soul = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.HIGGSFIELD_SOUL,
    );

    expect(heygen).toMatchObject({
      category: ModelCategory.VIDEO,
      cost: 0,
      isActive: false,
      label: 'HeyGen Video',
      provider: ModelProvider.HEYGEN,
    });
    expect(genjutsu).toMatchObject({
      category: ModelCategory.VIDEO,
      cost: 0,
      isActive: false,
      label: 'Genjutsu',
      provider: ModelProvider.HIGGSFIELD,
    });
    expect(soul?.provider).toBe(ModelProvider.HIGGSFIELD);
    expect(heygen?.providerCostUsd).toBeUndefined();
    expect(genjutsu?.providerCostUsd).toBeUndefined();
  });

  it('seeds HeyGen photo animation active, public and priced per second', () => {
    expect(
      UNIFIED_MODEL_CATALOG.find(
        (entry) => entry.key === MODEL_KEYS.HEYGEN_AVATAR,
      ),
    ).toMatchObject({
      category: ModelCategory.AVATAR,
      cost: 65,
      isActive: true,
      isDefault: false,
      isPublic: true,
      lifecycle: ModelLifecycle.AVAILABLE,
      pricingType: PricingType.PER_SECOND,
      provider: ModelProvider.HEYGEN,
      providerCostUsd: 0.0385,
    });
  });

  it('seeds curated media rows with providerCostUsd for live-margin billing', () => {
    const curatedWithUsd = UNIFIED_MODEL_CATALOG.filter(
      (entry) => entry.isActive && entry.providerCostUsd != null,
    );
    expect(curatedWithUsd.length).toBeGreaterThanOrEqual(5);
    for (const row of curatedWithUsd) {
      expect(row.providerCostUsd).toBeGreaterThan(0);
    }
  });

  it('never seeds two rows on one (provider, endpoint)', () => {
    // `models_provider_endpoint_key` is unique, and the seed writes
    // `endpoint ?? key`; a duplicate aborts the whole boot reconcile.
    const owners = new Map<string, string>();
    for (const entry of UNIFIED_MODEL_CATALOG) {
      const identity = `${entry.provider}|${entry.endpoint ?? entry.key}`;
      expect(owners.get(identity), identity).toBeUndefined();
      owners.set(identity, entry.key);
    }
  });
});

describe('brand vision catalog models (#6727)', () => {
  const ocr = UNIFIED_MODEL_CATALOG.find(
    (entry) => entry.key === BRAND_VISION_OCR_MODEL_KEY,
  );
  const detect = UNIFIED_MODEL_CATALOG.find(
    (entry) => entry.key === BRAND_VISION_DETECT_MODEL_KEY,
  );

  it('registers the OCR model on Replicate with a pinned version and per-second L40S price', () => {
    expect(ocr).toMatchObject({
      capabilities: [BRAND_OCR_CAPABILITY],
      isActive: true,
      isDefault: false,
      isPublic: false,
      lifecycle: ModelLifecycle.AVAILABLE,
      pricingType: PricingType.PER_SECOND,
      provider: ModelProvider.REPLICATE,
      providerCostUsd: 0.000975,
    });
    expect(ocr?.externalId).toMatch(
      /^lucataco\/florence-2-large:[0-9a-f]{64}$/,
    );
  });

  it('registers the detector on Replicate with a pinned version and per-second T4 price', () => {
    expect(detect).toMatchObject({
      capabilities: [BRAND_DETECTION_CAPABILITY],
      isActive: true,
      isDefault: false,
      isPublic: false,
      lifecycle: ModelLifecycle.AVAILABLE,
      pricingType: PricingType.PER_SECOND,
      provider: ModelProvider.REPLICATE,
      providerCostUsd: 0.000225,
    });
    expect(detect?.externalId).toMatch(
      /^adirik\/owlvit-base-patch32:[0-9a-f]{64}$/,
    );
  });

  it('keeps both out of generation and agent routing', () => {
    for (const row of [ocr, detect]) {
      expect(row?.category).toBe(ModelCategory.TEXT);
      expect(row?.capabilities).not.toContain(AGENT_CHAT_CAPABILITY);
      // The router only routes RECOMMENDED rows.
      expect(row?.lifecycle).not.toBe(ModelLifecycle.RECOMMENDED);
    }
    for (const catalog of [
      getModelCatalogForDeployment(true),
      getModelCatalogForDeployment(false),
    ]) {
      const textDefaults = catalog.filter(
        (entry) =>
          entry.category === ModelCategory.TEXT &&
          entry.isDefault &&
          !entry.capabilities?.includes(AGENT_CHAT_CAPABILITY),
      );
      expect(textDefaults).toEqual([]);
    }
  });

  it('carries exactly one capability tag per job so a select can filter on it', () => {
    expect(
      UNIFIED_MODEL_CATALOG.filter((entry) =>
        entry.capabilities?.includes(BRAND_OCR_CAPABILITY),
      ).map((entry) => entry.key),
    ).toEqual([BRAND_VISION_OCR_MODEL_KEY]);
    expect(
      UNIFIED_MODEL_CATALOG.filter((entry) =>
        entry.capabilities?.includes(BRAND_DETECTION_CAPABILITY),
      ).map((entry) => entry.key),
    ).toEqual([BRAND_VISION_DETECT_MODEL_KEY]);
  });
});

describe('model version lifecycle', () => {
  const byKey = new Map(
    UNIFIED_MODEL_CATALOG.map((entry) => [entry.key, entry]),
  );

  it('flags older media versions Legacy without a successor', () => {
    for (const key of [
      MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_4_5,
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1,
      MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
    ]) {
      expect(byKey.get(key), key).toMatchObject({
        lifecycle: ModelLifecycle.LEGACY,
      });
      expect(byKey.get(key), key).not.toHaveProperty('succeededBy');
    }
  });

  it('retires models the provider no longer serves', () => {
    for (const key of [
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V1_6_PRO,
      MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_3,
      MODEL_KEYS.REPLICATE_GOOGLE_VEO_3,
      MODEL_KEYS.REPLICATE_META_LLAMA_3_1_405B_INSTRUCT,
      MODEL_KEYS.REPLICATE_DEEPSEEK_AI_DEEPSEEK_R1,
      MODEL_KEYS.REPLICATE_GOOGLE_GEMINI_3_PRO,
      MODEL_KEYS.OPENROUTER_XAI_GROK_4_1_FAST,
      MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_DEV,
      MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_FLEX,
      MODEL_KEYS.FAL_STABLE_VIDEO,
      MODEL_KEYS.FAL_LUMA_DREAM_MACHINE,
    ])
      expect(byKey.get(key)?.lifecycle, key).toBe(ModelLifecycle.RETIRED);
  });

  it('keeps the fal models whose endpoint ids moved and points them at the live id', () => {
    expect(byKey.get(MODEL_KEYS.FAL_SEEDANCE_2_0)).toMatchObject({
      endpoint: 'bytedance/seedance-2.0/text-to-video',
    });
    expect(byKey.get(MODEL_KEYS.FAL_ELEVEN_LABS_TTS)).toMatchObject({
      endpoint: 'fal-ai/elevenlabs/tts/multilingual-v2',
    });
    expect(byKey.get(MODEL_KEYS.FAL_GPT_IMAGE_2)).toMatchObject({
      endpoint: 'openai/gpt-image-2',
    });
    expect(byKey.get(MODEL_KEYS.FAL_RECRAFT_V4_PRO)).toMatchObject({
      endpoint: 'fal-ai/recraft/v4/pro/text-to-image',
    });
    expect(byKey.get(MODEL_KEYS.FAL_KLING_VIDEO_V3_PRO)).toMatchObject({
      endpoint: 'fal-ai/kling-video/v3/pro/text-to-video',
    });
    expect(byKey.get(MODEL_KEYS.FAL_PIXVERSE_V6)).toMatchObject({
      endpoint: 'fal-ai/pixverse/v6/text-to-video',
    });
    for (const key of [
      MODEL_KEYS.FAL_SEEDANCE_2_0,
      MODEL_KEYS.FAL_ELEVEN_LABS_TTS,
      MODEL_KEYS.FAL_RECRAFT_V4_PRO,
      MODEL_KEYS.FAL_KLING_VIDEO_V3_PRO,
      MODEL_KEYS.FAL_PIXVERSE_V6,
    ])
      expect(byKey.get(key)?.lifecycle, key).not.toBe(ModelLifecycle.RETIRED);
  });

  it('seeds fal GPT Image 2.6 priced and active on the live text endpoints', () => {
    expect(byKey.get(MODEL_KEYS.FAL_GPT_IMAGE_2_6_FLARE)).toMatchObject({
      cost: 18,
      endpoint: 'openai/gpt-image-2.6/flare/text-to-image',
      isActive: true,
      isPublic: true,
      providerCostUsd: 0.05268,
      provider: ModelProvider.FAL,
    });
    expect(byKey.get(MODEL_KEYS.FAL_GPT_IMAGE_2_6_SUNBURST)).toMatchObject({
      cost: 18,
      endpoint: 'openai/gpt-image-2.6/sunburst/text-to-image',
      isActive: true,
      isPublic: true,
      providerCostUsd: 0.05268,
      provider: ModelProvider.FAL,
    });
  });

  it.each([
    [
      MODEL_KEYS.FAL_MAI_IMAGE_2_7,
      'microsoft/mai-image-2.7/text-to-image',
      13,
      0,
    ],
    [MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT, 'microsoft/mai-image-2.7/edit', 18, 5],
    [
      MODEL_KEYS.FAL_MAI_IMAGE_2_7_FLASH,
      'microsoft/mai-image-2.7/flash/text-to-image',
      4,
      0,
    ],
    [
      MODEL_KEYS.FAL_MAI_IMAGE_2_7_FLASH_EDIT,
      'microsoft/mai-image-2.7/flash/edit',
      6,
      5,
    ],
  ])(
    'seeds fal MAI-Image %s on %s at %s credits taking %s reference images',
    (key, endpoint, cost, maxReferences) => {
      // The edit endpoints are image-edit rows, apart from generation.
      const category = endpoint.endsWith('/edit')
        ? ModelCategory.IMAGE_EDIT
        : ModelCategory.IMAGE;
      expect(byKey.get(key)).toMatchObject({
        category,
        cost,
        endpoint,
        isActive: true,
        isDefault: false,
        isPublic: true,
        provider: ModelProvider.FAL,
      });
      expect(MODEL_OUTPUT_CAPABILITIES[key]).toMatchObject({
        category,
        maxReferences,
      });
      // The model key is the fal selection key for the endpoint, so dispatch
      // and the rate sheet resolve the same endpoint.
      expect(key).toBe(`fal/${endpoint}`);
    },
  );

  it('keeps the image generation default off the MAI-Image rows', () => {
    const defaults = [...byKey.values()].filter(
      (entry) => entry.category === ModelCategory.IMAGE && entry.isDefault,
    );
    expect(defaults.map((entry) => entry.key)).not.toEqual(
      expect.arrayContaining([MODEL_KEYS.FAL_MAI_IMAGE_2_7]),
    );
  });

  it('retires Grok 4.1 Fast and keeps priced Grok 4.3 live', () => {
    expect(byKey.get(MODEL_KEYS.OPENROUTER_XAI_GROK_4_1_FAST)?.lifecycle).toBe(
      ModelLifecycle.RETIRED,
    );
    expect(byKey.get(MODEL_KEYS.OPENROUTER_XAI_GROK_4_3)).toMatchObject({
      inputCostPerMillionTokens: 1.25,
      isPublic: false,
      lifecycle: ModelLifecycle.AVAILABLE,
      outputCostPerMillionTokens: 2.5,
      provider: ModelProvider.OPENROUTER,
    });
  });

  it('carries no successor field on any catalog row', () => {
    for (const entry of UNIFIED_MODEL_CATALOG) {
      expect(entry, entry.key).not.toHaveProperty('succeededBy');
    }
  });

  it.each([
    MODEL_KEYS.GENFEED_AI_FLUX_DEV,
    MODEL_KEYS.GENFEED_AI_FLUX_DEV_PULID,
    MODEL_KEYS.GENFEED_AI_FLUX2_DEV,
    MODEL_KEYS.GENFEED_AI_FLUX2_DEV_PULID,
    MODEL_KEYS.GENFEED_AI_FLUX2_DEV_PULID_LORA,
    MODEL_KEYS.GENFEED_AI_FLUX2_DEV_PULID_UPSCALE,
    MODEL_KEYS.GENFEED_AI_FLUX2_KLEIN,
    MODEL_KEYS.GENFEED_AI_Z_IMAGE_TURBO,
    MODEL_KEYS.GENFEED_AI_Z_IMAGE_TURBO_LORA,
  ])('retires the Genfeed fleet model %s on every deployment', (key) => {
    expect(byKey.get(key)).toMatchObject({
      isActive: false,
      isPublic: false,
      lifecycle: ModelLifecycle.RETIRED,
    });
  });
});
