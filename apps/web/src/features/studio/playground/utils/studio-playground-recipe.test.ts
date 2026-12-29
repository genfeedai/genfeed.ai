import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import {
  IMAGE_EDIT_CONTRACT_VERSION,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import type { StudioPlaygroundJob } from '@/features/studio/playground/types';
import { buildRepromptData } from './generation-payloads';
import {
  formatStudioRecipePrompt,
  groupStudioPlaygroundJobsByRun,
  readStudioCrunRecipeControls,
  recipeFromIngredient,
  recipeFromPromptData,
  recipeFromRepromptData,
  resolveAspectRatioFromDimensions,
  resolveRecipeForJob,
  settingsPatchFromRecipe,
  studioIngredientAccessibleLabel,
} from './studio-playground-recipe';
import {
  buildStudioPromptData,
  getDefaultStudioPlaygroundSettings,
} from './studio-playground-settings';

function buildJob(
  overrides: Partial<StudioPlaygroundJob> = {},
): StudioPlaygroundJob {
  return {
    createdAt: 1,
    id: 'job-1',
    prompt: 'a prompt',
    status: IngredientStatus.GENERATED,
    type: 'image',
    ...overrides,
  };
}

describe('resolveAspectRatioFromDimensions', () => {
  it('maps a 4:5 pixel pair back onto the aspect ladder', () => {
    expect(resolveAspectRatioFromDimensions(816, 1024)).toBe('4:5');
  });

  it('returns undefined for unusable sizes', () => {
    expect(resolveAspectRatioFromDimensions(0, 1024)).toBeUndefined();
  });
});

describe('recipeFromPromptData', () => {
  it('captures the enriched schema, not just the raw composer text', () => {
    const settings = {
      ...getDefaultStudioPlaygroundSettings('image'),
      aspectRatio: '4:5',
      camera: 'macro',
      lighting: 'golden hour',
      modelKey: 'flux-dev',
      mood: 'confident',
      outputs: 4,
      promptTemplate: 'product-photo',
      scene: 'rooftop',
      style: 'cinematic',
    };
    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'A founder at a desk',
      references: ['https://cdn.example/ref.png'],
      settings,
      type: 'image',
    });
    const recipe = recipeFromPromptData(promptData, 'image', settings);

    expect(recipe).toMatchObject({
      aspectRatio: '4:5',
      brandingMode: 'brand',
      camera: 'macro',
      lighting: 'golden hour',
      modelKey: 'flux-dev',
      mood: 'confident',
      outputs: 4,
      promptTemplate: 'product-photo',
      references: ['https://cdn.example/ref.png'],
      scene: 'rooftop',
      style: 'cinematic',
      text: 'A founder at a desk',
      type: 'image',
    });
  });

  it('records the subject and action so Vary and Remix start from them', () => {
    const settings = {
      ...getDefaultStudioPlaygroundSettings('image'),
      action: 'walking toward the camera',
      subject: 'a courier',
    };
    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'A rainy street',
      references: [],
      settings,
      type: 'image',
    });

    const recipe = recipeFromPromptData(promptData, 'image', settings);

    expect(recipe).toMatchObject({
      action: 'walking toward the camera',
      subject: 'a courier',
    });
    expect(settingsPatchFromRecipe(recipe)).toMatchObject({
      action: 'walking toward the camera',
      subject: 'a courier',
    });
    const formatted = formatStudioRecipePrompt(recipe);
    expect(formatted).toContain('Subject: a courier');
    expect(formatted).toContain('Action: walking toward the camera');
  });

  it('never records brand enrichment on for music, avatar, or voice (#4676)', () => {
    const settings = getDefaultStudioPlaygroundSettings('music');
    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'An upbeat jingle',
      settings,
      type: 'music',
    });

    // The raw `brandingMode` field defaults to 'brand' regardless of type —
    // reading it directly (the old bug) would record "Brand enrichment: on"
    // for a type that never applied it. `isBrandingEnabled` is the truthful,
    // capability-gated flag `buildStudioPromptData` computes.
    expect(promptData.brandingMode).toBe('brand');
    expect(promptData.isBrandingEnabled).toBe(false);
    expect(
      recipeFromPromptData(promptData, 'music', settings).brandingMode,
    ).toBe('off');
  });
});

describe('formatStudioRecipePrompt', () => {
  it('shows the provider-bound recipe instead of the raw box contents', () => {
    const raw = 'A founder at a desk';
    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: raw,
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        mood: 'confident',
        promptTemplate: 'product-photo',
        style: 'editorial',
      },
      type: 'image',
    });
    const recipe = recipeFromPromptData(
      promptData,
      'image',
      getDefaultStudioPlaygroundSettings('image'),
    );
    recipe.mood = 'confident';
    recipe.promptTemplate = 'product-photo';
    recipe.style = 'editorial';
    const formatted = formatStudioRecipePrompt(recipe);

    expect(formatted).toContain(raw);
    expect(formatted).toContain('Brand enrichment: on');
    expect(formatted).toContain('Template: product-photo');
    expect(formatted).toContain('Style: editorial');
    expect(formatted).toContain('Mood: confident');
    expect(formatted).not.toBe(raw);
  });

  it('omits the Brand enrichment line rather than guessing when the brand state is unknown (#4676)', () => {
    const formatted = formatStudioRecipePrompt({
      blacklist: [],
      isAudioEnabled: false,
      outputs: 1,
      references: [],
      style: '',
      tags: [],
      text: 'Original prompt',
      type: 'image',
    });

    expect(formatted).not.toContain('Brand enrichment');
  });
});

describe('recipeFromRepromptData', () => {
  it('carries look fields forward from buildRepromptData', () => {
    const ingredient = {
      height: 1024,
      metadata: {
        camera: '85mm',
        mood: 'moody',
        style: 'noir',
      },
      metadataHeight: 1024,
      metadataModel: 'flux-dev',
      metadataWidth: 816,
      promptText: 'Original prompt',
      width: 816,
    } as unknown as IIngredient;

    const data = buildRepromptData(
      ingredient,
      IngredientCategory.IMAGE,
      'brand-1',
      [],
    );
    const recipe = recipeFromRepromptData(data, 'image');

    expect(recipe.text).toBe('Original prompt');
    expect(recipe.camera).toBe('85mm');
    expect(recipe.mood).toBe('moody');
    expect(recipe.style).toBe('noir');
    expect(recipe.aspectRatio).toBe('4:5');
    expect(recipe.modelKey).toBe('flux-dev');
    expect(recipe.outputs).toBe(1);
  });

  it('records brand voice as unknown rather than off, for a type that supports it (#4676)', () => {
    // buildRepromptData never carries isBrandingEnabled/brandingMode — the
    // recipe must not guess "off" and silently disable brand voice on Vary.
    const ingredient = {
      height: 1024,
      metadata: {},
      metadataHeight: 1024,
      metadataWidth: 816,
      promptText: 'Original prompt',
      width: 816,
    } as unknown as IIngredient;
    const data = buildRepromptData(
      ingredient,
      IngredientCategory.IMAGE,
      'brand-1',
      [],
    );
    expect(data.isBrandingEnabled).toBeUndefined();

    expect(recipeFromRepromptData(data, 'image').brandingMode).toBeUndefined();
  });

  it('still records a decisive off for types brand voice can never reach', () => {
    const ingredient = {
      metadata: {},
      promptText: 'A jingle',
    } as unknown as IIngredient;
    const data = buildRepromptData(
      ingredient,
      IngredientCategory.MUSIC,
      'brand-1',
      [],
    );

    expect(recipeFromRepromptData(data, 'music').brandingMode).toBe('off');
  });
});

describe('recipeFromIngredient', () => {
  const baseIngredient = {
    metadataHeight: 1024,
    metadataWidth: 1024,
    promptText: 'A founder at a desk',
  } as unknown as IIngredient;

  it('reads a stored "brand" brandingMode', () => {
    const ingredient = {
      ...baseIngredient,
      metadata: { brandingMode: 'brand' },
    } as unknown as IIngredient;

    expect(recipeFromIngredient(ingredient, 'image').brandingMode).toBe(
      'brand',
    );
  });

  it('reads a stored "off" brandingMode', () => {
    const ingredient = {
      ...baseIngredient,
      metadata: { brandingMode: 'off' },
    } as unknown as IIngredient;

    expect(recipeFromIngredient(ingredient, 'image').brandingMode).toBe('off');
  });

  it('records unknown rather than off when metadata never stored a brand state (#4676)', () => {
    const ingredient = {
      ...baseIngredient,
      metadata: {},
    } as unknown as IIngredient;

    expect(
      recipeFromIngredient(ingredient, 'image').brandingMode,
    ).toBeUndefined();
  });

  it('still records a decisive off for types brand voice can never reach', () => {
    const ingredient = {
      ...baseIngredient,
      metadata: { brandingMode: 'brand' },
    } as unknown as IIngredient;

    expect(recipeFromIngredient(ingredient, 'voice').brandingMode).toBe('off');
  });
});

describe('settingsPatchFromRecipe', () => {
  it('restores composer settings so Vary can tweak rather than retype', () => {
    const patch = settingsPatchFromRecipe({
      aspectRatio: '9:16',
      blacklist: ['watermark'],
      brandingMode: 'brand',
      camera: 'macro',
      isAudioEnabled: false,
      lighting: 'golden hour',
      modelKey: 'flux-dev',
      mood: 'confident',
      outputs: 4,
      promptTemplate: 'product-photo',
      references: [],
      resolution: '2K',
      style: 'cinematic',
      tags: ['launch'],
      text: 'A founder at a desk',
      type: 'image',
    });

    expect(patch).toMatchObject({
      aspectRatio: '9:16',
      brandingMode: 'brand',
      camera: 'macro',
      lighting: 'golden hour',
      modelKey: 'flux-dev',
      mood: 'confident',
      outputs: 4,
      promptTemplate: 'product-photo',
      resolution: '2K',
      style: 'cinematic',
    });
  });

  const avatarRecipe = {
    aspectRatio: '1:1',
    blacklist: [],
    isAudioEnabled: false,
    outputs: 1,
    references: [],
    style: '',
    tags: [],
    text: 'Hello',
    type: 'avatar' as const,
  };

  it('restores the delivery and format an avatar was made with', () => {
    expect(
      settingsPatchFromRecipe({
        ...avatarRecipe,
        avatarDelivery: 'direct',
        resolution: '2k',
      }),
    ).toMatchObject({
      aspectRatio: '1:1',
      avatarDelivery: 'direct',
      resolution: '2k',
    });
  });

  it('ignores the square an older avatar recipe recorded but never used', () => {
    const patch = settingsPatchFromRecipe({
      ...avatarRecipe,
      resolution: '1K',
    });

    expect(patch).not.toHaveProperty('aspectRatio');
    expect(patch).not.toHaveProperty('resolution');
  });

  it('omits brandingMode from the patch when the recipe does not know it, so Vary never silently disables brand voice (#4676)', () => {
    const patch = settingsPatchFromRecipe({
      blacklist: [],
      isAudioEnabled: false,
      outputs: 1,
      references: [],
      style: '',
      tags: [],
      text: 'Original prompt',
      type: 'image',
    });

    expect(patch).not.toHaveProperty('brandingMode');
  });
});

describe('groupStudioPlaygroundJobsByRun', () => {
  it('groups N outputs from one submit under a single run', () => {
    const jobs = [
      buildJob({ createdAt: 40, id: 'a', runId: 'run-1' }),
      buildJob({ createdAt: 39, id: 'b', runId: 'run-1' }),
      buildJob({ createdAt: 38, id: 'c', runId: 'run-1' }),
      buildJob({ createdAt: 37, id: 'd', runId: 'run-1' }),
      buildJob({ createdAt: 10, id: 'solo' }),
    ];

    const runs = groupStudioPlaygroundJobsByRun(jobs);

    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ id: 'run-1' });
    expect(runs[0]?.jobs.map((job) => job.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(runs[1]?.id).toBe('solo');
    expect(runs[1]?.jobs).toHaveLength(1);
  });
});

describe('resolveRecipeForJob', () => {
  it('keeps legacy effective text inspectable without claiming original intent or brand state', () => {
    const recipe = resolveRecipeForJob(
      buildJob({ prompt: 'Brand harness instructions' }),
    );
    expect(recipe?.text).toBe('Brand harness instructions');
    expect(recipe?.originalText).toBeUndefined();
    expect(recipe?.brandingMode).toBeUndefined();
  });

  it('captures original draft bytes independently from the effective payload', () => {
    const settings = getDefaultStudioPlaygroundSettings('image');
    const recipe = recipeFromPromptData(
      buildStudioPromptData({
        brandId: 'brand-1',
        promptText: 'Effective text',
        settings,
        type: 'image',
      }),
      'image',
      settings,
      '  Original\nuser intent  ',
    );
    expect(recipe.originalText).toBe('  Original\nuser intent  ');
    expect(recipe.text).toBe('Effective text');
  });

  it('bounds an explicit uploaded label and keeps legacy provider prompts out of reference names', () => {
    const label = 'Uploaded source '.repeat(20);
    const uploaded = {
      id: 'source-1',
      status: IngredientStatus.UPLOADED,
      metadataLabel: label,
    } as IIngredient;
    expect(studioIngredientAccessibleLabel(uploaded, 'Untitled asset')).toBe(
      `${label.slice(0, 99)}…`,
    );
    expect(
      studioIngredientAccessibleLabel(
        {
          ...uploaded,
          status: IngredientStatus.GENERATED,
          metadataLabel: undefined,
          promptText: label,
        },
        'Untitled asset',
      ),
    ).toBe('Untitled asset');
    expect(uploaded.metadataLabel).toBe(label);
  });

  it('hydrates clean intent only from a receipt belonging to the persisted asset brand', () => {
    const ingredient = {
      id: 'asset-1',
      brandId: 'brand-1',
      promptText: 'Effective text',
      generationHarness: {
        originalPrompt: '  User intent  ',
        enhancedPrompt: 'Effective text',
        brandId: 'brand-1',
        status: 'applied',
        source: 'brand',
        appliedPacks: [],
      },
    } as unknown as IIngredient;
    expect(recipeFromIngredient(ingredient, 'image').originalText).toBe(
      '  User intent  ',
    );
    expect(
      recipeFromIngredient({ ...ingredient, brandId: 'other-brand' }, 'image')
        .originalText,
    ).toBeUndefined();
    expect(
      recipeFromIngredient(
        { ...ingredient, generationHarness: undefined },
        'image',
      ).originalText,
    ).toBeUndefined();
    expect(
      recipeFromIngredient({ ...ingredient, isDeleted: true }, 'image')
        .originalText,
    ).toBeUndefined();
  });

  it('prefers the submit-time recipe over reconstructing from the card prompt', () => {
    const recipe = recipeFromPromptData(
      buildStudioPromptData({
        brandId: 'brand-1',
        promptText: 'Enriched',
        settings: {
          ...getDefaultStudioPlaygroundSettings('image'),
          style: 'editorial',
        },
        type: 'image',
      }),
      'image',
      {
        ...getDefaultStudioPlaygroundSettings('image'),
        style: 'editorial',
      },
    );
    const resolved = resolveRecipeForJob(
      buildJob({ prompt: 'Raw box', recipe }),
    );

    expect(resolved?.text).toBe('Enriched');
    expect(resolved?.style).toBe('editorial');
  });
});

describe('Crun recipe residual preservation', () => {
  const kling = {
    modelKey: 'crun/kling/v2-5-turbo-pro',
    contractVersion: 'video-v1',
    guidanceScale: 0,
    negativePrompt: '  exact submitted bytes  ',
  };
  it('clones model/version and exact zero/false/negative bytes without catalog inference', () => {
    const copy = readStudioCrunRecipeControls(kling, 'video', kling.modelKey);
    expect(copy).toEqual(kling);
    expect(copy).not.toBe(kling);
    const veo = {
      modelKey: 'crun/google/veo3-1-fast-t2v',
      contractVersion: 'video-v1',
      translatePrompt: false,
    };
    expect(readStudioCrunRecipeControls(veo, 'video', veo.modelKey)).toEqual(
      veo,
    );
  });
  it.each([
    { ...kling, guidanceScale: Infinity },
    { ...kling, guidanceScale: null },
    { ...kling, translatePrompt: false },
    { ...kling, quoteId: 'secret' },
    { ...kling, duration: 10 },
    { ...kling, resolution: '720p' },
    { ...kling, aspectRatio: '21:9' },
    { ...kling, contractVersion: '' },
  ])('rejects incompatible stored controls %j', (value) => {
    expect(
      readStudioCrunRecipeControls(value, 'video', kling.modelKey),
    ).toBeUndefined();
  });
  it('captures and restores a cloned matching residual but clears one for legacy Crun recipes', () => {
    const settings = {
      ...getDefaultStudioPlaygroundSettings('video'),
      modelKey: kling.modelKey,
      duration: 10,
      resolution: '',
      crunControls: kling,
    };
    const recipe = recipeFromPromptData(
      buildStudioPromptData({
        type: 'video',
        promptText: 'Motion',
        settings,
        brandId: 'brand-1',
      }),
      'video',
      settings,
    );
    expect(recipe.crunControls).toEqual(kling);
    expect(recipe.crunControls).not.toBe(kling);
    expect(settingsPatchFromRecipe(recipe).crunControls).toEqual(kling);
    expect(
      settingsPatchFromRecipe({ ...recipe, crunControls: undefined }),
    ).toHaveProperty('crunControls', undefined);
    expect(
      readStudioCrunRecipeControls(kling, 'image', kling.modelKey),
    ).toBeUndefined();
  });
});

describe('saved image editing recipes', () => {
  it('restores the original target, mask, output count and seed rather than the edited result', () => {
    const imageEdit = {
      contractVersion: IMAGE_EDIT_CONTRACT_VERSION,
      operation: 'image-edit' as const,
      model: MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5,
      sourceIds: ['original', 'reference'],
      maskId: 'mask',
      size: 'source' as const,
      quality: 'medium' as const,
      outputs: 3,
      seed: 0,
    };
    const recipe = recipeFromIngredient(
      {
        id: 'edited-result',
        category: IngredientCategory.IMAGE,
        imageEdit,
        promptText: 'Change the sign',
        metadataModel: imageEdit.model,
      } as IIngredient,
      'image-edit',
    );
    expect(recipe).toMatchObject({
      text: 'Change the sign',
      imageEdit,
      references: ['original', 'reference'],
      outputs: 3,
      brandingMode: 'off',
    });
    expect(settingsPatchFromRecipe(recipe)).toMatchObject({
      modelKey: imageEdit.model,
      editPrimaryId: 'original',
      editSize: 'source',
      editSeed: 0,
      outputs: 3,
    });
    expect(formatStudioRecipePrompt(recipe)).toContain(
      'Mask: black changes, white stays',
    );
  });
});
