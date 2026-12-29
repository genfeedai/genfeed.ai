import { ModelCategory } from '..';
import { FLUX_3_ASPECT_RATIOS } from './flux-3-image.constant';
import { ASPECT_RATIOS } from './model-aspect-ratios.constant';
import { MODEL_KEYS } from './model-keys.constant';

export type ModelCapabilityCategory =
  | ModelCategory.TEXT
  | ModelCategory.EMBEDDING
  | ModelCategory.IMAGE
  | ModelCategory.IMAGE_EDIT
  | ModelCategory.IMAGE_UPSCALE
  | ModelCategory.VIDEO
  | ModelCategory.VIDEO_EDIT
  | ModelCategory.VIDEO_UPSCALE
  | ModelCategory.MUSIC
  | ModelCategory.VOICE
  | ModelCategory.AVATAR
  | ModelCategory.MODEL_3D;

export interface BaseModelCapability {
  category: ModelCapabilityCategory;
  maxOutputs: number;
  isBatchSupported: boolean;
  maxReferences: number;
}

export interface ImageModelCapability extends BaseModelCapability {
  category: ModelCategory.IMAGE;
  isReferencesMandatory?: boolean;
  isImagenModel?: boolean;
  aspectRatios?: readonly string[];
  defaultAspectRatio?: string;
  /** Native OpenAPI `quality` enum for the selected model. Empty = no control. */
  qualityOptions?: readonly string[];
  /** Highest billed band. `auto` is never the default — it would undercharge. */
  defaultQuality?: string;
}

export interface VideoModelCapability extends BaseModelCapability {
  category: ModelCategory.VIDEO;
  /**
   * Cheaper siblings a draft runs on, tried in order: same family, a fraction
   * of the provider rate. A model without siblings drafts on itself at its
   * lowest resolution and shortest length.
   */
  draftModelKeys?: readonly string[];
  hasEndFrame?: boolean;
  hasNativeExtend?: boolean;
  hasSourceVideoEdit?: boolean;
  hasAudioReferences?: boolean;
  maxAudioReferences?: number;
  hasVideoReferences?: boolean;
  maxVideoReferences?: number;
  hasInterpolation?: boolean;
  hasSpeech?: boolean;
  hasAudioToggle?: boolean;
  hasDurationEditing?: boolean;
  hasResolutionOptions?: boolean;
  requiresFirstFrame?: boolean;
  /**
   * The provider takes no aspect-ratio control and sizes the clip from the
   * first frame, so the selected aspect ratio is not a guaranteed output.
   * Set only where the dispatch mapper sends no aspect field, or where a
   * paid run showed the provider ignoring the field it was sent.
   */
  hasSourceDerivedAspect?: boolean;
  aspectRatios?: readonly string[];
  defaultAspectRatio?: string;
  usesOrientation?: boolean;
  durations?: readonly number[];
  /**
   * Clip lengths a resolution is limited to when the provider caps it below
   * `durations` (Hailuo 1080p runs 6 s only). Keys are provider resolution
   * values; a resolution without an entry accepts every duration.
   */
  durationsByResolution?: Readonly<Record<string, readonly number[]>>;
  defaultDuration?: number;
}

export interface TextModelCapability extends BaseModelCapability {
  category: ModelCategory.TEXT;
}

export interface EmbeddingModelCapability extends BaseModelCapability {
  category: ModelCategory.EMBEDDING;
}

export interface ImageEditModelCapability extends BaseModelCapability {
  category: ModelCategory.IMAGE_EDIT;
  aspectRatios?: readonly string[];
  defaultAspectRatio?: string;
}

export interface ImageUpscaleModelCapability extends BaseModelCapability {
  category: ModelCategory.IMAGE_UPSCALE;
  maxUpscaleFactor?: number;
}

export interface VideoEditModelCapability extends BaseModelCapability {
  category: ModelCategory.VIDEO_EDIT;
  hasDurationEditing?: boolean;
  aspectRatios?: readonly string[];
  defaultAspectRatio?: string;
  durations?: readonly number[];
  defaultDuration?: number;
}

export interface VideoUpscaleModelCapability extends BaseModelCapability {
  category: ModelCategory.VIDEO_UPSCALE;
  maxUpscaleFactor?: number;
}

export interface MusicModelCapability extends BaseModelCapability {
  category: ModelCategory.MUSIC;
  hasDurationEditing?: boolean;
  durations?: readonly number[];
  defaultDuration?: number;
  /** Provider can render a purely instrumental track with no vocals. */
  supportsInstrumental?: boolean;
  /** Provider can render sung/spoken vocals over the track. */
  supportsVocals?: boolean;
  /** Provider accepts explicit lyrics/composition structure (verses, chorus). */
  supportsLyrics?: boolean;
  /** Languages the vocal model supports (empty/omitted for instrumental-only). */
  languages?: readonly string[];
}

export interface VoiceModelCapability extends BaseModelCapability {
  category: ModelCategory.VOICE;
  hasDurationEditing?: boolean;
  aspectRatios?: readonly string[];
  defaultAspectRatio?: string;
  durations?: readonly number[];
  defaultDuration?: number;
}

export interface AvatarModelCapability extends BaseModelCapability {
  category: ModelCategory.AVATAR;
  hasDurationEditing?: boolean;
  aspectRatios?: readonly string[];
  defaultAspectRatio?: string;
  durations?: readonly number[];
  defaultDuration?: number;
}

export type ModelOutputCapability =
  | ImageModelCapability
  | ImageEditModelCapability
  | ImageUpscaleModelCapability
  | VideoModelCapability
  | VideoEditModelCapability
  | VideoUpscaleModelCapability
  | TextModelCapability
  | EmbeddingModelCapability
  | MusicModelCapability
  | VoiceModelCapability
  | AvatarModelCapability;

/** OpenAPI `quality` enum for GPT Image 1.5 / 2. Highest billed band is `high`. */
export const GPT_IMAGE_QUALITY_OPTIONS = [
  'low',
  'medium',
  'high',
  'auto',
] as const;

/** OpenAPI `quality` enum for GPT Image 2.5 Flare / Sunburst. Highest billed band is `max`. */
export const GPT_IMAGE_2_5_QUALITY_OPTIONS = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'auto',
] as const;

export const MODEL_OUTPUT_CAPABILITIES: Record<string, ModelOutputCapability> =
  {
    [MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_3]: {
      aspectRatios: ASPECT_RATIOS.IMAGEN,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      isImagenModel: true,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_3_FAST]: {
      aspectRatios: ASPECT_RATIOS.IMAGEN,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      isImagenModel: true,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4]: {
      aspectRatios: ASPECT_RATIOS.IMAGEN,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      isImagenModel: true,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4_FAST]: {
      aspectRatios: ASPECT_RATIOS.IMAGEN,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      isImagenModel: true,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4_ULTRA]: {
      aspectRatios: ASPECT_RATIOS.IMAGEN,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      isImagenModel: true,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA]: {
      aspectRatios: ASPECT_RATIOS.NANO_BANANA,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 15,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO]: {
      aspectRatios: ASPECT_RATIOS.NANO_BANANA,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 14,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2]: {
      aspectRatios: ASPECT_RATIOS.NANO_BANANA_2,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 14,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_1]: {
      aspectRatios: ASPECT_RATIOS.NANO_BANANA_2,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 14,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3]: {
      aspectRatios: ASPECT_RATIOS.NANO_BANANA_3,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 14,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_LITE]: {
      aspectRatios: ASPECT_RATIOS.NANO_BANANA_2,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 14,
    },
    [MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_4]: {
      aspectRatios: ASPECT_RATIOS.SEEDREAM,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 10,
    },
    [MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_4_5]: {
      aspectRatios: ASPECT_RATIOS.SEEDREAM,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: true,
      maxOutputs: 4,
      maxReferences: 14,
    },
    [MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_LITE]: {
      aspectRatios: ASPECT_RATIOS.SEEDREAM,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: true,
      maxOutputs: 4,
      maxReferences: 14,
    },
    [MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_PRO]: {
      aspectRatios: ASPECT_RATIOS.SEEDREAM,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 10,
    },
    [MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_0]: {
      aspectRatios: ASPECT_RATIOS.SEEDANCE,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 10, 15],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 9,
    },
    [MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_0_FAST]: {
      aspectRatios: ASPECT_RATIOS.SEEDANCE,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 10, 15],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 9,
    },
    // Flagship multimodal video (native audio, up to 30s). Expensive — prefer
    // short drafts; bill per second at the 720p-safe unit cost in the catalog.
    [MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5]: {
      aspectRatios: ASPECT_RATIOS.SEEDANCE,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [4, 5, 8, 10, 15, 20, 30],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasNativeExtend: true,
      hasResolutionOptions: true,
      hasVideoReferences: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 30,
      maxVideoReferences: 10,
    },
    [MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_CHARACTER]: {
      aspectRatios: ASPECT_RATIOS.IDEOGRAM,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      isReferencesMandatory: true,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_V3_BALANCED]: {
      aspectRatios: ASPECT_RATIOS.IDEOGRAM,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 4,
    },
    [MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_V3_QUALITY]: {
      aspectRatios: ASPECT_RATIOS.IDEOGRAM,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 4,
    },
    [MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_V3_TURBO]: {
      aspectRatios: ASPECT_RATIOS.IDEOGRAM,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 4,
    },

    // Recraft Models
    [MODEL_KEYS.REPLICATE_RECRAFT_AI_RECRAFT_V4]: {
      aspectRatios: ASPECT_RATIOS.RECRAFT,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_RECRAFT_AI_RECRAFT_V4_PRO]: {
      aspectRatios: ASPECT_RATIOS.RECRAFT,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },

    [MODEL_KEYS.REPLICATE_XAI_GROK_IMAGINE_IMAGE]: {
      aspectRatios: ASPECT_RATIOS.GROK_IMAGE,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },

    // Black Forest Labs Models
    [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_1_1_PRO]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_DEV]: {
      aspectRatios: ASPECT_RATIOS.FLUX_V2,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 4,
    },
    [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B]: {
      aspectRatios: ASPECT_RATIOS.FLUX_2_KLEIN,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 5,
    },
    [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_FLEX]: {
      aspectRatios: ASPECT_RATIOS.FLUX_V2,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 10,
    },
    [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_PRO]: {
      aspectRatios: ASPECT_RATIOS.FLUX_V2,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 8,
    },
    [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_KONTEXT_PRO]: {
      aspectRatios: ASPECT_RATIOS.FLUX_KONTEXT,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_KONTEXT_MAX]: {
      aspectRatios: ASPECT_RATIOS.FLUX_KONTEXT,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_MAX]: {
      aspectRatios: ASPECT_RATIOS.FLUX_V2,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 8,
    },
    [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL]: {
      aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'],
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },

    [MODEL_KEYS.REPLICATE_GOOGLE_VEO_2]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 6, 7, 8],
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 8,
      draftModelKeys: [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_FAST],
      durations: [4, 6, 8],
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_FAST]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 8,
      durations: [4, 6, 8],
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 8,
      draftModelKeys: [
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_LITE,
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST,
      ],
      durations: [4, 6, 8],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 3,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 8,
      draftModelKeys: [
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_LITE,
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST,
      ],
      durations: [4, 6, 8],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_LITE]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 8,
      durations: [4, 6, 8],
      hasAudioToggle: false,
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },

    [MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_1_5]: {
      aspectRatios: ['1:1', '3:2', '2:3'],
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      defaultQuality: 'high',
      isBatchSupported: false,
      maxOutputs: 10,
      maxReferences: 10,
      qualityOptions: GPT_IMAGE_QUALITY_OPTIONS,
    },

    [MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2]: {
      aspectRatios: ASPECT_RATIOS.GPT_IMAGE,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      defaultQuality: 'high',
      isBatchSupported: false,
      maxOutputs: 10,
      maxReferences: 10,
      qualityOptions: GPT_IMAGE_QUALITY_OPTIONS,
    },

    [MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_FLARE]: {
      aspectRatios: ASPECT_RATIOS.GPT_IMAGE_2_5,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      defaultQuality: 'high',
      isBatchSupported: false,
      maxOutputs: 10,
      maxReferences: 16,
      qualityOptions: GPT_IMAGE_2_5_QUALITY_OPTIONS,
    },

    [MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_SUNBURST]: {
      aspectRatios: ASPECT_RATIOS.GPT_IMAGE_2_5,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      defaultQuality: 'high',
      isBatchSupported: false,
      maxOutputs: 10,
      maxReferences: 16,
      qualityOptions: GPT_IMAGE_2_5_QUALITY_OPTIONS,
    },

    [MODEL_KEYS.REPLICATE_QWEN_QWEN_IMAGE]: {
      aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'],
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },

    [MODEL_KEYS.REPLICATE_RUNWAYML_GEN4_IMAGE_TURBO]: {
      aspectRatios: ['16:9', '9:16', '4:3', '3:4', '1:1', '21:9'],
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 3,
    },

    [MODEL_KEYS.REPLICATE_RUNWAYML_GEN_4_5]: {
      aspectRatios: ASPECT_RATIOS.RUNWAY_GEN4,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 10],
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },

    [MODEL_KEYS.REPLICATE_FAST_FLUX_TRAINER]: {
      aspectRatios: ['1:1', '9:16', '16:9', '3:4', '4:3'],
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: true,
      maxOutputs: 4,
      maxReferences: 1,
    },

    [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE]: {
      category: ModelCategory.IMAGE,
      aspectRatios: [...FLUX_3_ASPECT_RATIOS],
      defaultAspectRatio: 'auto',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 10,
    },
    [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT]: {
      category: ModelCategory.IMAGE_EDIT,
      aspectRatios: [...FLUX_3_ASPECT_RATIOS],
      defaultAspectRatio: 'auto',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 10,
    },
    [MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5]: {
      category: ModelCategory.IMAGE_EDIT,
      isBatchSupported: true,
      maxOutputs: 8,
      maxReferences: 5,
    },

    [MODEL_KEYS.REPLICATE_LUMA_REFRAME_IMAGE]: {
      aspectRatios: ASPECT_RATIOS.LUMA_REFRAME,
      category: ModelCategory.IMAGE_EDIT,
      defaultAspectRatio: '9:16',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_LUMA_REFRAME_VIDEO]: {
      aspectRatios: ASPECT_RATIOS.LUMA_REFRAME,
      category: ModelCategory.VIDEO_EDIT,
      defaultAspectRatio: '9:16',
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },

    // Lip-sync re-times an existing clip to supplied audio; the clip length
    // sets the billed seconds, so it has no duration of its own to choose.
    [MODEL_KEYS.REPLICATE_SYNC_LIPSYNC_2]: {
      category: ModelCategory.VIDEO_EDIT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_SYNC_LIPSYNC_2_PRO]: {
      category: ModelCategory.VIDEO_EDIT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },
    // Video translation dubs and lip-syncs an existing clip; the source length
    // sets the billed seconds, so it has no duration of its own to choose.
    [MODEL_KEYS.HEYGEN_VIDEO_TRANSLATION]: {
      category: ModelCategory.VIDEO_EDIT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },

    [MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE]: {
      category: ModelCategory.IMAGE_UPSCALE,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE]: {
      category: ModelCategory.VIDEO_UPSCALE,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER]: {
      category: ModelCategory.VIDEO_UPSCALE,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },
    // Backup Topaz route on fal, seeded inactive: the upscale services still
    // dispatch to Replicate, and fal's watcher keeps these contracts current.
    [MODEL_KEYS.FAL_TOPAZ_IMAGE_UPSCALE]: {
      category: ModelCategory.IMAGE_UPSCALE,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
      maxUpscaleFactor: 6,
    },
    [MODEL_KEYS.FAL_TOPAZ_VIDEO_UPSCALE]: {
      category: ModelCategory.VIDEO_UPSCALE,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
      maxUpscaleFactor: 4,
    },

    [MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO]: {
      aspectRatios: ['16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '1:1'],
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2]: {
      aspectRatios: ['16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '1:1'],
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    /**
     * P-Video 2 Pro (Replicate schema read 2026-11-24): text or a first image,
     * 5-15 s, 480p, 768p and 1080p (1080p generates at 768p and upscales).
     */
    [MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2_PRO]: {
      aspectRatios: ['16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '1:1'],
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_2_I2V_FAST]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5],
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasResolutionOptions: true,
      // The mapper sends aspect_ratio, yet a paid v0.2.15 run (#7946) with
      // 9:16 selected rendered 1:1: the clip follows the source image.
      hasSourceDerivedAspect: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 2,
      requiresFirstFrame: true,
    },

    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V1_6_PRO]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 10],
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 4,
    },
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1]: {
      aspectRatios: [],
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 10],
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
      requiresFirstFrame: true,
    },
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1_MASTER]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 10],
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_5_TURBO_PRO]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 10],
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasAudioToggle: true,
      hasDurationEditing: true,
      // The provider schema lists `end_image` (requires `start_image`).
      hasEndFrame: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    // Kling 4.0 (https://replicate.com/kwaivgi/kling-v4.0): 3-30 s, 720p or
    // 1080p, start/middle/end keyframes, up to 10 images in total and
    // reference/source videos (3-30 s each, 30 s combined, up to five). No audio or negative-prompt input.
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4]: {
      aspectRatios: ASPECT_RATIOS.KLING_4,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: Array.from({ length: 28 }, (_, index) => index + 3),
      hasDurationEditing: true,
      hasEndFrame: true,
      hasResolutionOptions: true,
      // The page says the first frame, end frame, middle images or base
      // video set the aspect ratio when present.
      hasSourceDerivedAspect: true,
      hasSourceVideoEdit: true,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 10,
      maxVideoReferences: 5,
    },
    // Kling 4.0 Flash (https://replicate.com/kwaivgi/kling-v4-flash): the
    // faster, cheaper 4.0 at 720p only, 3-20 s. It takes a first frame and up
    // to 10 images in total and reference videos (3-20 s each, 20 s in
    // total; up to five including the source), but no end frame, middle images or
    // resolution.
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH]: {
      aspectRatios: ASPECT_RATIOS.KLING_4,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: Array.from({ length: 18 }, (_, index) => index + 3),
      hasDurationEditing: true,
      // The page says the first frame or base video sets the aspect ratio.
      hasSourceDerivedAspect: true,
      hasSourceVideoEdit: true,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 10,
      maxVideoReferences: 5,
    },
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 7,
      maxVideoReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_AVATAR_V2]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 10,
      durations: [5, 10, 15, 30, 60],
      hasDurationEditing: false,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },

    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 10],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    // Kling v3 motion control (https://replicate.com/kwaivgi/kling-v3-motion-control):
    // a character image plus one reference video of 3-30 s. The output runs as
    // long as the reference video (10 s at most when the image sets the
    // orientation), so there is no duration input.
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_MOTION_CONTROL]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO_EDIT,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5],
      hasDurationEditing: false,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_O1]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO_EDIT,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [3, 5, 10],
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 4,
    },

    [MODEL_KEYS.REPLICATE_PIXVERSE_PIXVERSE_V6]: {
      aspectRatios: ASPECT_RATIOS.PIXVERSE,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 8, 10, 15],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_XAI_GROK_IMAGINE_VIDEO]: {
      aspectRatios: ASPECT_RATIOS.GROK_IMAGE,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      // No audio toggle: Replicate's schema (2026-11-29) has no audio input, so
      // a toggle would be a pricing selector the provider never prices. Stated
      // as false, not left out: the catalog sync skips a field the entry omits,
      // so an omitted flag would leave `true` on the production row.
      hasAudioToggle: false,
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },

    // MiniMax H3 / Hailuo
    // Verified Replicate H3 schema (2026-10-23): audio conditions generation; it is not a pass-through lock.
    [MODEL_KEYS.REPLICATE_MINIMAX_H3]: {
      hasAudioReferences: true,
      maxAudioReferences: 3,
      aspectRatios: ASPECT_RATIOS.SEEDANCE,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 1,
      // One first frame plus up to nine reference images.
      maxReferences: 10,
      maxVideoReferences: 3,
    },
    // H3 Lite and H3 Highspeed share H3's inputs (Replicate model pages,
    // 2026-11-04): 4-15 s, first/last frame, up to 9 reference images, 3 videos
    // and 3 audio clips. Lite renders 480P/768P and Highspeed 768P only.
    [MODEL_KEYS.REPLICATE_MINIMAX_H3_LITE]: {
      aspectRatios: ASPECT_RATIOS.SEEDANCE,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasAudioReferences: true,
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxAudioReferences: 3,
      maxOutputs: 1,
      maxReferences: 10,
      maxVideoReferences: 3,
    },
    [MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED]: {
      aspectRatios: ASPECT_RATIOS.SEEDANCE,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasAudioReferences: true,
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasSpeech: true,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxAudioReferences: 3,
      maxOutputs: 1,
      maxReferences: 10,
      maxVideoReferences: 3,
    },
    [MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3]: {
      aspectRatios: ASPECT_RATIOS.HAILUO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 6,
      // Replicate: "1080p videos are limited to 6-second duration".
      durations: [6, 10],
      durationsByResolution: { '1080p': [6] },
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST]: {
      aspectRatios: ASPECT_RATIOS.HAILUO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 6,
      // Replicate: "1080p videos are limited to 6-second duration".
      durations: [6, 10],
      durationsByResolution: { '1080p': [6] },
      hasDurationEditing: true,
      hasResolutionOptions: true,
      isBatchSupported: false,
      // The Replicate input carries no aspect ratio; the clip follows the
      // first frame (a square image renders 768 x 768).
      hasSourceDerivedAspect: true,
      maxOutputs: 4,
      maxReferences: 1,
      requiresFirstFrame: true,
    },

    // Vidu
    [MODEL_KEYS.REPLICATE_VIDU_Q3_PRO]: {
      aspectRatios: ASPECT_RATIOS.VIDU,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 8,
      durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.REPLICATE_VIDU_Q3_TURBO]: {
      aspectRatios: ASPECT_RATIOS.VIDU,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 8,
      durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },

    // WAN Video 2.7
    [MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_7_T2V]: {
      aspectRatios: ASPECT_RATIOS.WAN_27,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 0,
    },

    // Wan 3.0: text-to-video, or image-to-video from one first-frame image
    // (https://replicate.com/alibaba/wan-3, 2-30 s, 480p/720p/1080p).
    [MODEL_KEYS.REPLICATE_ALIBABA_WAN_3]: {
      aspectRatios: ASPECT_RATIOS.WAN_3,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: Array.from({ length: 29 }, (_, index) => index + 2),
      hasDurationEditing: true,
      hasResolutionOptions: true,
      // The page says the input image's aspect ratio wins over aspect_ratio.
      hasSourceDerivedAspect: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },

    // HappyWan: text-to-video, first/last frame image-to-video, or up to 50
    // reference images with native audio (https://replicate.com/alibaba/happywan
    // and https://fal.ai/models/alibaba/happy-wan/text-to-video, 2-45 s,
    // 480p/720p/1080p). Reference videos are omitted because input video
    // seconds are billed separately.
    [MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN]: {
      aspectRatios: ASPECT_RATIOS.HAPPYWAN,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: Array.from({ length: 44 }, (_, index) => index + 2),
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasEndFrame: true,
      hasResolutionOptions: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 50,
    },

    [MODEL_KEYS.REPLICATE_META_MUSICGEN]: {
      category: ModelCategory.MUSIC,
      defaultDuration: 10,
      durations: [5, 10, 15, 30],
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
      supportsInstrumental: true,
      supportsLyrics: false,
      supportsVocals: false,
    },

    // fal.ai: https://fal.ai/learn/devs/elevenlabs-music-user-guide — 3s-10min
    // range; our own CreateMusicDto caps duration at 90s so the offered steps
    // stay inside both bounds.
    [MODEL_KEYS.FAL_ELEVENLABS_MUSIC]: {
      category: ModelCategory.MUSIC,
      defaultDuration: 30,
      durations: [10, 15, 20, 30, 45, 60, 90],
      hasDurationEditing: true,
      isBatchSupported: false,
      languages: ['en'],
      maxOutputs: 4,
      maxReferences: 0,
      supportsInstrumental: true,
      supportsLyrics: true,
      supportsVocals: true,
    },

    // fal.ai: https://fal.ai/models/fal-ai/lyria3/pro/api — input schema is
    // only `{ prompt, image_url }`. There is no duration, seed,
    // instrumental, or lyrics parameter, so both an instrumental hint and
    // explicit lyrics are folded into the prompt text (see
    // FalMusicGenerationProviderAdapter) instead of sent as dedicated
    // fields — best-effort, but real enough to keep the controls enabled.
    // Duration genuinely has no such fallback (fal silently drops it), so
    // that control alone stays off.
    [MODEL_KEYS.FAL_LYRIA3_PRO]: {
      category: ModelCategory.MUSIC,
      hasDurationEditing: false,
      isBatchSupported: false,
      languages: ['en', 'es', 'fr', 'de', 'ja', 'ko', 'pt'],
      maxOutputs: 4,
      maxReferences: 0,
      supportsInstrumental: true,
      supportsLyrics: true,
      supportsVocals: true,
    },

    // Mureka platform docs: https://platform.mureka.ai/docs/api/operations/post-v1-song-generate.html
    // Direct integration (not fal/Replicate) — lyrics-first song generation.
    [MODEL_KEYS.MUREKA_V9]: {
      category: ModelCategory.MUSIC,
      hasDurationEditing: false,
      isBatchSupported: false,
      languages: ['en', 'zh'],
      maxOutputs: 4,
      maxReferences: 0,
      supportsInstrumental: true,
      supportsLyrics: true,
      supportsVocals: true,
    },

    [MODEL_KEYS.ARGIL_ATOM]: {
      aspectRatios: ASPECT_RATIOS.ARGIL,
      category: ModelCategory.VOICE,
      defaultAspectRatio: '9:16',
      defaultDuration: 10,
      durations: [5, 10, 15, 30],
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },

    /**
     * Photo animation (`POST /v3/videos` with `type: image`), rendered by
     * Avatar IV and billed per output second at its photo-avatar rate.
     */
    [MODEL_KEYS.HEYGEN_AVATAR]: {
      aspectRatios: ASPECT_RATIOS.HEYGEN,
      category: ModelCategory.AVATAR,
      defaultAspectRatio: '16:9',
      defaultDuration: 10,
      durations: [5, 10, 15, 30],
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },
    /**
     * HeyGen Avatar IV on `POST /v3/videos` (`type: avatar`), the default
     * engine for every look. Billed per output second by avatar type.
     */
    [MODEL_KEYS.HEYGEN_AVATAR_IV]: {
      aspectRatios: ASPECT_RATIOS.HEYGEN,
      category: ModelCategory.AVATAR,
      defaultAspectRatio: '9:16',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    /**
     * HeyGen Avatar V (`engine: { type: 'avatar_v' }`). Only digital-twin
     * looks whose `supported_api_engines` include `avatar_v`.
     */
    [MODEL_KEYS.HEYGEN_AVATAR_V]: {
      aspectRatios: ASPECT_RATIOS.HEYGEN,
      category: ModelCategory.AVATAR,
      defaultAspectRatio: '9:16',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    /**
     * HeyGen Avatar 6 and Avatar 6 Turbo (`engine: { type: 'heygen-avatar-6' }`
     * or `'heygen-avatar-6-turbo'`). Any look whose `supported_api_engines`
     * list the engine; HeyGen does not accept a raw image for either.
     */
    [MODEL_KEYS.HEYGEN_AVATAR_6]: {
      aspectRatios: ASPECT_RATIOS.HEYGEN,
      category: ModelCategory.AVATAR,
      defaultAspectRatio: '9:16',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    [MODEL_KEYS.HEYGEN_AVATAR_6_TURBO]: {
      aspectRatios: ASPECT_RATIOS.HEYGEN,
      category: ModelCategory.AVATAR,
      defaultAspectRatio: '9:16',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    /**
     * HeyGen Voice (`heygen-voice-1`) on the synchronous
     * `POST /v3/models/audio/tts`. It speaks only with a HeyGen Voice clone
     * (`voice_id`) that the API key's workspace owns; text is 1–5,000 characters.
     */
    [MODEL_KEYS.HEYGEN_VOICE]: {
      category: ModelCategory.VOICE,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    /**
     * ElevenLabs text-to-speech, called with the organization's own
     * ElevenLabs key and a voice from its account or the voice catalog.
     * Per-request text limits live in
     * `VOICE_SPEECH_MODELS`.
     */
    [MODEL_KEYS.ELEVENLABS_V4]: {
      category: ModelCategory.VOICE,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    [MODEL_KEYS.ELEVENLABS_V4_TURBO]: {
      category: ModelCategory.VOICE,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    [MODEL_KEYS.ELEVENLABS_MULTILINGUAL_V2]: {
      category: ModelCategory.VOICE,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    [MODEL_KEYS.ELEVENLABS_FLASH_V2_5]: {
      category: ModelCategory.VOICE,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    /**
     * HeyGen Video (`heygen-video-1`) on the HeyGen v3 models API.
     * Duration is 5–15s. Image-to-video uses one still; extra stills or
     * clips switch the request to reference-to-video.
     */
    [MODEL_KEYS.HEYGEN_VIDEO]: {
      aspectRatios: ASPECT_RATIOS.HEYGEN_VIDEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 9,
      maxVideoReferences: 3,
    },

    [MODEL_KEYS.REPLICATE_OPENAI_SORA_2]: {
      aspectRatios: ASPECT_RATIOS.SORA,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 8,
      durations: [4, 8, 12],
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
      usesOrientation: true,
    },
    [MODEL_KEYS.REPLICATE_OPENAI_SORA_2_PRO]: {
      aspectRatios: ASPECT_RATIOS.SORA,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 8,
      durations: [4, 8, 12],
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
      usesOrientation: true,
    },

    [MODEL_KEYS.KLINGAI_V2]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.LEONARDOAI]: {
      aspectRatios: ASPECT_RATIOS.IMAGEN,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.RUNWAYML]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.SDXL]: {
      aspectRatios: ASPECT_RATIOS.IMAGEN,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    /**
     * DoP image-to-video takes `{ prompt, image_url }` and derives length
     * from the source still. Studio must send a first frame.
     */
    [MODEL_KEYS.HIGGSFIELD_DOP_LITE]: {
      category: ModelCategory.VIDEO,
      hasDurationEditing: false,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
      requiresFirstFrame: true,
    },
    [MODEL_KEYS.HIGGSFIELD_DOP_TURBO]: {
      category: ModelCategory.VIDEO,
      hasDurationEditing: false,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
      requiresFirstFrame: true,
    },
    [MODEL_KEYS.HIGGSFIELD_DOP_STANDARD]: {
      category: ModelCategory.VIDEO,
      hasDurationEditing: false,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
      requiresFirstFrame: true,
    },
    /**
     * Genjutsu motion transfer. Length and frame follow the source video.
     * One to eight character stills replace the person in that clip.
     */
    [MODEL_KEYS.HIGGSFIELD_GENJUTSU]: {
      category: ModelCategory.VIDEO,
      hasDurationEditing: false,
      hasResolutionOptions: true,
      hasSpeech: false,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 8,
      maxVideoReferences: 1,
      requiresFirstFrame: true,
    },
    /**
     * Genjutsu object swap: replaces an object in the source clip with one to
     * eight reference stills. Length and frame follow the source video.
     */
    [MODEL_KEYS.HIGGSFIELD_GENJUTSU_OBJECT_SWAP]: {
      category: ModelCategory.VIDEO,
      hasDurationEditing: false,
      hasResolutionOptions: true,
      hasSpeech: false,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 8,
      maxVideoReferences: 1,
      requiresFirstFrame: true,
    },
    /**
     * Genjutsu restyle: re-renders the source clip in a catalog style preset,
     * keeping motion and audio. Up to five optional character stills.
     */
    [MODEL_KEYS.HIGGSFIELD_GENJUTSU_RESTYLE]: {
      category: ModelCategory.VIDEO,
      hasDurationEditing: false,
      hasResolutionOptions: true,
      hasSpeech: false,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 5,
      maxVideoReferences: 1,
    },
    /**
     * Cinema Studio 4.0 (documented 2026-11-15): text-to-video, or
     * reference-to-video when any image, video or audio list is nonempty.
     * 4 to 30 seconds, 480p or 720p, native audio. Up to 30 images, 10 videos
     * and 10 audio files, 50 in all.
     */
    [MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO]: {
      aspectRatios: ASPECT_RATIOS.HIGGSFIELD_CINEMA_STUDIO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: Array.from({ length: 27 }, (_, index) => index + 4),
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 30,
      maxVideoReferences: 10,
    },
    /** Soul 2: documented aspect_ratio + resolution, batch 1 or 4, no image ref. */
    [MODEL_KEYS.HIGGSFIELD_SOUL]: {
      aspectRatios: ASPECT_RATIOS.IMAGEN,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '4:3',
      isBatchSupported: true,
      maxOutputs: 4,
      maxReferences: 0,
    },
    /** Soul Standard and Soul Cinema (documented 2026-11-15): same controls as Soul 2. */
    [MODEL_KEYS.HIGGSFIELD_SOUL_STANDARD]: {
      aspectRatios: ASPECT_RATIOS.IMAGEN,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '4:3',
      isBatchSupported: true,
      maxOutputs: 4,
      maxReferences: 0,
    },
    /** Ads Studio: one brief renders 1 to 8 ad concepts; one image each. */
    [MODEL_KEYS.HIGGSFIELD_ADS_STUDIO]: {
      aspectRatios: ASPECT_RATIOS.HIGGSFIELD_ADS_STUDIO,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: true,
      maxOutputs: 8,
      maxReferences: 0,
    },
    [MODEL_KEYS.HIGGSFIELD_SOUL_CINEMA]: {
      aspectRatios: ASPECT_RATIOS.IMAGEN,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: true,
      maxOutputs: 4,
      maxReferences: 0,
    },

    [MODEL_KEYS.REPLICATE_DEEPSEEK_AI_DEEPSEEK_R1]: {
      category: ModelCategory.TEXT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    [MODEL_KEYS.REPLICATE_ANTHROPIC_CLAUDE_4_5_SONNET]: {
      category: ModelCategory.TEXT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    [MODEL_KEYS.REPLICATE_OPENAI_GPT_5_2]: {
      category: ModelCategory.TEXT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 10,
    },
    [MODEL_KEYS.REPLICATE_GOOGLE_GEMINI_3_PRO]: {
      category: ModelCategory.TEXT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 10,
    },
    [MODEL_KEYS.REPLICATE_META_LLAMA_3_1_405B_INSTRUCT]: {
      category: ModelCategory.TEXT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    // OpenRouter lists no endpoint for it since 2026-10; the registry row is
    // RETIRED onto Grok 4.3 so stored bindings keep resolving.
    [MODEL_KEYS.OPENROUTER_XAI_GROK_4_1_FAST]: {
      category: ModelCategory.TEXT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    // Not in the agent chat picker. Wired as `LLM_DEFAULTS.grokFast` for
    // TwitterPipelineService.draft. Do not move it onto the frontier Grok row
    // (that is how grok-4-fast became a 10x bill).
    [MODEL_KEYS.OPENROUTER_XAI_GROK_4_3]: {
      category: ModelCategory.TEXT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    // Previous product text fallback; `LLM_DEFAULTS.productTextFallback` is now
    // Gemini 4 Hydrogen. Not in the agent chat picker.
    [MODEL_KEYS.OPENROUTER_GOOGLE_GEMINI_3_8_FLASH]: {
      category: ModelCategory.TEXT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    // Product text — `LLM_DEFAULTS.productTextFallback` (posts, captions,
    // drafts, prompt enhancement, article review). Not in the agent chat picker.
    [MODEL_KEYS.OPENROUTER_GOOGLE_GEMINI_4_HYDROGEN]: {
      category: ModelCategory.TEXT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    // Content writing model — `LLM_DEFAULTS.contentWriting` (articles,
    // newsletters, captions, scripts, rewrites). Not in the agent chat picker.
    [MODEL_KEYS.OPENROUTER_GOOGLE_GEMINI_4_NEON]: {
      category: ModelCategory.TEXT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },

    [MODEL_KEYS.OPENROUTER_BAAI_BGE_LARGE_EN_V1_5]: {
      category: ModelCategory.EMBEDDING,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },

    // fal.ai models
    [MODEL_KEYS.FAL_NANO_BANANA_2]: {
      aspectRatios: ASPECT_RATIOS.NANO_BANANA_2,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 14,
    },
    // Seedream 5.5 text-to-image on fal (prompt only; edits are a separate
    // fal endpoint). Output is capped at six per request, four here like the
    // other Seedream rows.
    [MODEL_KEYS.FAL_SEEDREAM_5_5]: {
      aspectRatios: ASPECT_RATIOS.SEEDREAM,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 0,
    },
    [MODEL_KEYS.FAL_FLUX_2_PRO]: {
      aspectRatios: ASPECT_RATIOS.FLUX_V2,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 8,
    },
    [MODEL_KEYS.FAL_RECRAFT_V4_PRO]: {
      aspectRatios: ASPECT_RATIOS.RECRAFT,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_GPT_IMAGE_2]: {
      aspectRatios: ASPECT_RATIOS.GPT_IMAGE,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      defaultQuality: 'high',
      isBatchSupported: false,
      maxOutputs: 10,
      maxReferences: 10,
      qualityOptions: GPT_IMAGE_QUALITY_OPTIONS,
    },
    // GPT Image 2.6 on fal (checked 2026-11-05). Text endpoint only: fal's
    // `.../edit` endpoints are not registered, so reference images are refused.
    [MODEL_KEYS.FAL_GPT_IMAGE_2_6_FLARE]: {
      aspectRatios: ASPECT_RATIOS.GPT_IMAGE_2_5,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      defaultQuality: 'high',
      isBatchSupported: false,
      maxOutputs: 10,
      maxReferences: 0,
      qualityOptions: GPT_IMAGE_QUALITY_OPTIONS,
    },
    [MODEL_KEYS.FAL_GPT_IMAGE_2_6_SUNBURST]: {
      aspectRatios: ASPECT_RATIOS.GPT_IMAGE_2_5,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      defaultQuality: 'high',
      isBatchSupported: false,
      maxOutputs: 10,
      maxReferences: 0,
      qualityOptions: GPT_IMAGE_QUALITY_OPTIONS,
    },
    // MAI-Image-2.7 on fal (checked 2026-11-24). The text endpoints take a
    // prompt only; the edit endpoints require one to five source images. Both
    // return one image per call, so more outputs run as separate calls.
    [MODEL_KEYS.FAL_MAI_IMAGE_2_7]: {
      aspectRatios: ASPECT_RATIOS.GPT_IMAGE_2_5,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 0,
    },
    [MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT]: {
      category: ModelCategory.IMAGE_EDIT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 5,
    },
    [MODEL_KEYS.FAL_MAI_IMAGE_2_7_FLASH]: {
      aspectRatios: ASPECT_RATIOS.GPT_IMAGE_2_5,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 0,
    },
    [MODEL_KEYS.FAL_MAI_IMAGE_2_7_FLASH_EDIT]: {
      category: ModelCategory.IMAGE_EDIT,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 5,
    },
    [MODEL_KEYS.FAL_KLING_VIDEO_V3_PRO]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_KLING_VIDEO_V3_PRO_IMAGE_TO_VIDEO]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_KLING_VIDEO_V3_STANDARD_TEXT_TO_VIDEO]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_KLING_VIDEO_V3_STANDARD_IMAGE_TO_VIDEO]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_PIXVERSE_V6]: {
      aspectRatios: ASPECT_RATIOS.PIXVERSE,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 8, 10, 15],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_FLUX_DEV]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_FLUX_SCHNELL]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_FLUX_PRO]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_KLING_VIDEO]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 10],
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_LUMA_DREAM_MACHINE]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 10],
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_RUNWAY_GEN3]: {
      aspectRatios: ASPECT_RATIOS.RUNWAY_GEN4,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 10,
      durations: [5, 10],
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_SEEDANCE_2_0]: {
      aspectRatios: ASPECT_RATIOS.KLING,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 10, 15],
      hasAudioToggle: true,
      hasDurationEditing: true,
      hasEndFrame: false,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 8,
      durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 3,
    },
    /**
     * HeyGen Video 1 through fal: text, first image or references (up to nine
     * images, three clips). fal takes 5-30 s; the catalog stops at 15 s, the
     * same cap as HeyGen's own route.
     */
    [MODEL_KEYS.FAL_HEYGEN_VIDEO]: {
      aspectRatios: ASPECT_RATIOS.HEYGEN_VIDEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 9,
      maxVideoReferences: 3,
    },
    /**
     * Seedance 2.0 Mini through fal, the reference endpoint: up to nine images
     * and three clips, at least one of either. 480p and 720p, native audio.
     */
    [MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_0_MINI]: {
      aspectRatios: ASPECT_RATIOS.SEEDANCE,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: Array.from({ length: 12 }, (_, index) => index + 4),
      hasDurationEditing: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 9,
      maxVideoReferences: 3,
    },
    /**
     * Seedance 2.6 through fal: text, first and last frames, or up to 30
     * reference images. 720p, 1080p and 4K with native audio.
     */
    [MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6]: {
      aspectRatios: ASPECT_RATIOS.SEEDANCE,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: Array.from({ length: 27 }, (_, index) => index + 4),
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 30,
    },
    [MODEL_KEYS.FAL_KLING_V4_5_PREVIEW]: {
      aspectRatios: ASPECT_RATIOS.KLING_4_5,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 10,
      durations: Array.from({ length: 43 }, (_, index) => index + 3),
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasResolutionOptions: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    /**
     * Meta Muse Video 2 through fal: text, first image, up to 20 reference
     * images, native continuation (`continue-video`), and video-to-video edits
     * (`video-to-video`, up to 5 clips). Audio is always generated and 720p is
     * the only output size.
     */
    [MODEL_KEYS.FAL_META_MUSE_VIDEO_2]: {
      aspectRatios: ASPECT_RATIOS.MUSE_VIDEO_2,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: Array.from({ length: 27 }, (_, index) => index + 4),
      hasDurationEditing: true,
      hasNativeExtend: true,
      hasResolutionOptions: true,
      hasSourceVideoEdit: true,
      hasSpeech: true,
      hasVideoReferences: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 20,
      maxVideoReferences: 5,
    },
    [MODEL_KEYS.FAL_MINIMAX_H3_MAX]: {
      aspectRatios: ASPECT_RATIOS.H3_MAX,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 5,
      durations: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      hasDurationEditing: true,
      hasEndFrame: true,
      hasInterpolation: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_MINIMAX_H3_MAX_DIRECTOR]: {
      aspectRatios: ASPECT_RATIOS.H3_MAX_DIRECTOR,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 900,
      durations: [60, 120, 180, 300, 600, 900],
      hasDurationEditing: true,
      hasEndFrame: true,
      hasResolutionOptions: true,
      hasSpeech: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_STABLE_VIDEO]: {
      aspectRatios: ASPECT_RATIOS.VEO,
      category: ModelCategory.VIDEO,
      defaultAspectRatio: '16:9',
      defaultDuration: 4,
      durations: [4, 8],
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 4,
      maxReferences: 1,
    },
    [MODEL_KEYS.FAL_ELEVEN_LABS_TTS]: {
      category: ModelCategory.VOICE,
      defaultDuration: 30,
      durations: [5, 10, 30, 60],
      hasDurationEditing: true,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    [MODEL_KEYS.FAL_FACE_SWAP]: {
      aspectRatios: ASPECT_RATIOS.IMAGEN,
      category: ModelCategory.IMAGE_EDIT,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 2,
    },
    [MODEL_KEYS.FAL_UPSCALER]: {
      category: ModelCategory.IMAGE_UPSCALE,
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 1,
      maxUpscaleFactor: 4,
    },

    [MODEL_KEYS.GENFEED_AI_FLUX_DEV]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    [MODEL_KEYS.GENFEED_AI_FLUX_DEV_PULID]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      isReferencesMandatory: true,
      maxOutputs: 1,
      maxReferences: 1,
    },
    [MODEL_KEYS.GENFEED_AI_Z_IMAGE_TURBO]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    [MODEL_KEYS.GENFEED_AI_FLUX2_DEV]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    [MODEL_KEYS.GENFEED_AI_FLUX2_DEV_PULID]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      isReferencesMandatory: true,
      maxOutputs: 1,
      maxReferences: 1,
    },
    [MODEL_KEYS.GENFEED_AI_FLUX2_DEV_PULID_LORA]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      isReferencesMandatory: true,
      maxOutputs: 1,
      maxReferences: 1,
    },
    [MODEL_KEYS.GENFEED_AI_FLUX2_DEV_PULID_UPSCALE]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '4:5',
      isBatchSupported: false,
      isReferencesMandatory: true,
      maxOutputs: 1,
      maxReferences: 1,
    },
    [MODEL_KEYS.GENFEED_AI_FLUX2_KLEIN]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '1:1',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
    [MODEL_KEYS.GENFEED_AI_Z_IMAGE_TURBO_LORA]: {
      aspectRatios: ASPECT_RATIOS.FLUX_STANDARD,
      category: ModelCategory.IMAGE,
      defaultAspectRatio: '4:5',
      isBatchSupported: false,
      maxOutputs: 1,
      maxReferences: 0,
    },
  };

export interface MusicSettings {
  duration?: number;
  instrumental?: boolean;
  lyrics?: string;
}

export interface ResolvedMusicSettings {
  durations: readonly number[];
  defaultDuration?: number;
  hasDurationEditing: boolean;
  hasInstrumentalToggle: boolean;
  hasLyrics: boolean;
  isInstrumentalOnly: boolean;
}

/**
 * Capability lookup for a music model key. The key is registry metadata that
 * can arrive as `undefined`, `null`, or a non-string at runtime; anything but
 * a non-empty string fails closed to "no capabilities" instead of throwing
 * (#4733). Valid keys resolve exactly as before.
 */
export function resolveMusicSettings(
  modelKey?: string | null,
): ResolvedMusicSettings {
  const entry =
    typeof modelKey === 'string' && modelKey.length > 0
      ? MODEL_OUTPUT_CAPABILITIES[modelKey]
      : undefined;
  const capability =
    entry?.category === ModelCategory.MUSIC ? entry : undefined;
  const durations =
    capability?.hasDurationEditing === true ? (capability.durations ?? []) : [];
  return {
    defaultDuration: durations.length
      ? (capability?.defaultDuration ?? durations[0])
      : undefined,
    durations,
    hasDurationEditing: durations.length > 0,
    hasInstrumentalToggle:
      capability?.supportsVocals === true &&
      capability.supportsInstrumental === true,
    hasLyrics: capability?.supportsLyrics === true,
    isInstrumentalOnly:
      capability?.supportsInstrumental === true &&
      capability.supportsVocals === false,
  };
}

export function normalizeMusicSettings(
  modelKey: string | null | undefined,
  settings: MusicSettings,
): MusicSettings {
  const capability = resolveMusicSettings(modelKey);
  const requested = settings.duration;
  const duration = capability.hasDurationEditing
    ? typeof requested === 'number' && Number.isFinite(requested)
      ? capability.durations.reduce((closest, option) =>
          Math.abs(option - requested) < Math.abs(closest - requested) ||
          (Math.abs(option - requested) === Math.abs(closest - requested) &&
            option < closest)
            ? option
            : closest,
        )
      : capability.defaultDuration
    : undefined;
  const instrumental = capability.isInstrumentalOnly
    ? true
    : capability.hasInstrumentalToggle
      ? settings.instrumental === true
      : undefined;
  return {
    duration,
    instrumental,
    lyrics:
      capability.hasLyrics && instrumental !== true
        ? settings.lyrics
        : undefined,
  };
}
