import type { RouterPriority } from '../..';
import type {
  StudioPlaygroundCapabilities,
  StudioPlaygroundType,
} from './studio-playground.interface';

/**
 * Who last decided a setup field. Unset in {@link GenerationSetupSources} means
 * the agent owns the field and may re-recommend it on every prompt change.
 */
export type GenerationSetupSource = 'agent' | 'preset' | 'user';

/**
 * Types the shared setup can hold. Studio produces assets, so its registry is
 * {@link StudioPlaygroundType}; the agent composer also offers `text`, which is a
 * conversation turn rather than an asset and has no Studio configuration.
 */
export type GenerationSetupType = StudioPlaygroundType | 'text';

/**
 * The complete generation configuration one submit runs with, shared by the
 * agent composer and Studio. Field vocabulary matches
 * {@link StudioPlaygroundSettings} so payload builders stay untouched.
 */
export interface GenerationSetupValues {
  /** What the subject does; stored as a structured prompt slot. Free text. */
  action?: string;
  aspectRatio: string;
  /** Exact headline laid over a copy of a generated image by code. Images only. */
  brandLayerHeadline?: string;
  /** Lay the brand logo over a copy of a generated image. Images only. */
  brandLayerLogo?: boolean;
  brandingMode: 'brand' | 'off';
  camera?: string;
  cameraMovement?: string;
  duration?: number;
  /** Request a purely instrumental track — only meaningful for music models that support vocals/lyrics. */
  instrumental?: boolean;
  isPromptEnhanceEnabled: boolean;
  lens?: string;
  lighting?: string;
  /** Explicit lyrics/composition text — only meaningful for music models that support lyrics. */
  lyrics?: string;
  /**
   * The result asked for ('hd', 'product'…), which follows whichever model is
   * recommended for it. Empty when an exact model or Auto is chosen.
   */
  modelChoice?: string;
  /** Empty string = Auto; the server RouterService resolves the model. */
  modelKey: string;
  mood?: string;
  outputs: number;
  prioritize: RouterPriority;
  promptTemplate?: string;
  resolution?: string;
  scene?: string;
  style?: string;
  /** Who or what the shot is about; stored as a structured prompt slot. Free text. */
  subject?: string;
  type: GenerationSetupType;
}

export type GenerationSetupFieldKey = keyof GenerationSetupValues;

export type GenerationSetupSources = Partial<
  Record<GenerationSetupFieldKey, GenerationSetupSource>
>;

export interface GenerationSetup {
  /** Pinned preset. While set, agent recommendations never rewrite fields. */
  presetId?: string;
  sources: GenerationSetupSources;
  values: GenerationSetupValues;
}

/**
 * One agent recommendation pass. Every recommended key carries a
 * human-readable reason surfaced next to the field's provenance dot.
 */
export interface GenerationSetupRecommendation {
  reasons: Partial<Record<GenerationSetupFieldKey, string>>;
  values: Partial<GenerationSetupValues>;
}

export interface GenerationSetupRecommendationInput {
  capabilities: StudioPlaygroundCapabilities;
  hasZeroCredits?: boolean;
  /** Surfaces that let the agent pick image vs video leave this unset. */
  lockedType?: GenerationSetupType;
  prompt: string;
  type: GenerationSetupType;
}
