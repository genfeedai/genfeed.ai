import { MODEL_KEYS } from '@genfeedai/contracts/constants';

export interface VideoModelResolution {
  model: string;
  resolutions: Array<{
    isDraft?: boolean;
    value: string;
    label: string;
  }>;
  default: string;
}

export const videoModelResolutions: VideoModelResolution[] = [
  {
    default: '720p',
    model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '720p', value: '720p' },
    ],
  },
  {
    default: '2K',
    model: MODEL_KEYS.REPLICATE_MINIMAX_H3,
    resolutions: [
      { label: '768P', value: '768P' },
      { label: '2K', value: '2K' },
    ],
  },
  {
    default: '768P',
    model: MODEL_KEYS.REPLICATE_MINIMAX_H3_LITE,
    resolutions: [
      { label: '480P', value: '480P' },
      { label: '768P', value: '768P' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
    resolutions: [
      { label: '360p', value: '360p' },
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
      { label: '4K', value: '4k' },
    ],
  },
  {
    default: '768p',
    model: MODEL_KEYS.FAL_HEYGEN_VIDEO,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '768p', value: '768p' },
      { label: '1080p', value: '1080p' },
      { label: '2K', value: '2k' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_0_MINI,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '720p', value: '720p' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
      { label: '4K', value: '4k' },
    ],
  },
  {
    default: '1080p',
    model: MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
    resolutions: [{ label: '720p', value: '720p' }],
  },
  {
    default: '768P',
    model: MODEL_KEYS.FAL_MINIMAX_H3_MAX,
    resolutions: [
      { label: '480P', value: '480P' },
      { label: '768P', value: '768P' },
      { label: '1080P', value: '1080P' },
    ],
  },
  {
    default: '768P',
    model: MODEL_KEYS.FAL_MINIMAX_H3_MAX_DIRECTOR,
    resolutions: [
      { label: '480P', value: '480P' },
      { label: '768P', value: '768P' },
      { label: '1080P', value: '1080P' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_LITE,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '1080p',
    model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: 'std',
    model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_MOTION_CONTROL,
    resolutions: [
      { label: 'Standard', value: 'std' },
      { label: 'Pro', value: 'pro' },
    ],
  },
  {
    default: 'standard',
    model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO,
    resolutions: [
      { label: '720p', value: 'standard' },
      { label: '1080p', value: 'pro' },
      { label: '4K', value: '4k' },
    ],
  },
  {
    default: 'standard',
    model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO,
    resolutions: [
      { label: '720p', value: 'standard' },
      { label: '1080p', value: 'pro' },
      { label: '4K', value: '4k' },
    ],
  },
  {
    default: '1080p',
    model: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '768p',
    model: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2_PRO,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '768p', value: '768p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.REPLICATE_XAI_GROK_IMAGINE_VIDEO,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '720p', value: '720p' },
    ],
  },
  {
    default: '768p',
    model: MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3,
    resolutions: [
      { label: '768p', value: '768p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '768p',
    model: MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
    resolutions: [
      { label: '768p', value: '768p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.REPLICATE_VIDU_Q3_PRO,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.REPLICATE_VIDU_Q3_TURBO,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '1080p',
    model: MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_7_T2V,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '1080p',
    model: MODEL_KEYS.REPLICATE_ALIBABA_WAN_3,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '1080p',
    model: MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '1080p',
    model: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_FAST,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '1080p',
    model: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '1080p',
    model: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST,
    resolutions: [
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: 'high',
    model: MODEL_KEYS.REPLICATE_OPENAI_SORA_2_PRO,
    // `standard` is 1280×720. `high` is 1792×1024, not 1920×1080.
    resolutions: [
      { label: '720p', value: 'standard' },
      { label: 'High', value: 'high' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_2_I2V_FAST,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '720p', value: '720p' },
    ],
  },
  {
    default: '768p',
    model: MODEL_KEYS.HEYGEN_VIDEO,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '768p', value: '768p' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '720p', value: '720p' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.HIGGSFIELD_GENJUTSU,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.HIGGSFIELD_GENJUTSU_OBJECT_SWAP,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
  {
    default: '720p',
    model: MODEL_KEYS.HIGGSFIELD_GENJUTSU_RESTYLE,
    resolutions: [
      { label: '480p', value: '480p' },
      { label: '720p', value: '720p' },
      { label: '1080p', value: '1080p' },
    ],
  },
];

/**
 * Models that always render one size and have no resolution input. They offer
 * no choice, so they stay out of the table above and nothing is dispatched.
 */
const FIXED_VIDEO_RESOLUTIONS: Readonly<Record<string, string>> = {
  [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH]: '720p',
  [MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED]: '768P',
};

/** The only size a model without a resolution input renders, when known. */
export function getFixedVideoResolution(model: string): string | undefined {
  return FIXED_VIDEO_RESOLUTIONS[model];
}

function findModelConfig(model: string): VideoModelResolution | undefined {
  return videoModelResolutions.find((config) => config.model === model);
}

export function getVideoResolutionsByModel(
  model: string,
): Array<{ isDraft?: boolean; value: string; label: string }> {
  const resolutions = findModelConfig(model)?.resolutions ?? [];
  return resolutions.map((resolution, index) =>
    index === 0
      ? {
          ...resolution,
          isDraft: true,
          label: `${resolution.label} · Draft`,
        }
      : { ...resolution },
  );
}

export function getDefaultVideoResolution(model: string): string | undefined {
  return findModelConfig(model)?.default;
}

export function hasResolutionOptions(model: string): boolean {
  return findModelConfig(model) !== undefined;
}

const K_RESOLUTION = /^\d+k$/i;

type ResolutionModelRow = {
  defaultResolution?: string | null;
  key: string;
  resolutions?: readonly string[];
};

/**
 * The resolution choices for a model row. A curated model's table above wins
 * (it carries labels and draft tiers); a model approved from the provider list
 * offers the values stored on its row, read from its provider schema.
 */
export function resolveModelResolutionOptions(
  model: ResolutionModelRow,
): Array<{ isDraft?: boolean; value: string; label: string }> {
  const curated = getVideoResolutionsByModel(model.key);
  if (curated.length > 0) return curated;
  return (model.resolutions ?? []).map((value) => ({
    label: K_RESOLUTION.test(value) ? value.toUpperCase() : value,
    value,
  }));
}

/** The default resolution for a model row: the curated table, else its row. */
export function resolveModelDefaultResolution(
  model: ResolutionModelRow,
): string | undefined {
  return (
    getDefaultVideoResolution(model.key) ??
    (model.defaultResolution &&
    model.resolutions?.includes(model.defaultResolution)
      ? model.defaultResolution
      : model.resolutions?.[0])
  );
}

/** Use the provider's spelling when a saved size is valid for this model. */
export function matchVideoResolution(
  model: ResolutionModelRow,
  value: unknown,
): string | undefined {
  if (typeof value !== 'string') return undefined;
  return resolveModelResolutionOptions(model).find(
    (option) => option.value.toLowerCase() === value.toLowerCase(),
  )?.value;
}

/** Missing sizes use model defaults. Leave unlisted models to their reviewed schema. */
export function videoResolutionError(
  model: ResolutionModelRow,
  value: unknown,
): string | undefined {
  if (value == null || value === '' || matchVideoResolution(model, value))
    return undefined;
  const options = resolveModelResolutionOptions(model);
  if (!options.length) return undefined;
  return `Unsupported video resolution "${String(value)}". Choose ${options.map((option) => option.value).join(', ')}.`;
}
