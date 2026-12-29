import type { IngredientFormat, RouterPriority } from '../..';
import type {
  CrunImageQuoteControls,
  CrunVideoQuoteControls,
} from '../billing/crun-generation-quote.interface';
import type { IIngredient } from '../index';
import type { KnowledgeSelection } from '../knowledge-base/knowledge-retrieval.interface';
import type {
  GenerationBrandLayerRequest,
  GenerationPromptAuthor,
} from './generation-harness.interface';

export interface BaseGenerationPayload {
  requestedSkillSlugs?: string[];
  text: string;
  model?: string;
  autoSelectModel?: boolean;
  harness?: boolean;
  /**
   * The only client-chosen brand mode: `raw` generates with the prompt exactly
   * as typed and applies no brand identity. Approved and provisional modes are
   * resolved on the server and never sent.
   */
  brandMode?: 'raw';
  /** The user removed every brand reference Studio showed; the server adds none. */
  skipBrandReferences?: boolean;
  /** Explicit Knowledge pick; omit to let the brand's Knowledge apply automatically. */
  knowledge?: KnowledgeSelection;
  /** Set only when the prompt came from an agent proposal. */
  promptAuthor?: GenerationPromptAuthor;
  prioritize?: RouterPriority;
  brand?: string;
  references: string[];
  outputs: number;
  blacklist: string[];
  tags: string[];
  width: number;
  height: number;
  action?: string;
  camera?: string;
  style?: string;
  subject?: string;
  scene?: string;
  lighting?: string;
  mood?: string;
  isBrandingEnabled: boolean;
  brandingMode?: 'off' | 'brand';
  promptTemplate?: string;
  useTemplate?: boolean;
  folder?: string;
}

export interface VideoGenerationPayload extends BaseGenerationPayload {
  crunQuoteId?: string;
  crunControls?: CrunVideoQuoteControls;
  format: IngredientFormat;
  fontFamily?: string;
  sounds: string[];
  speech?: string;
  lens?: string;
  cameraMovement?: string;
  isAudioEnabled: boolean;
  /** A Studio draft: a cheap preview, stored on the output (#7729). */
  isDraft?: boolean;
  resolution?: string;
  duration?: number;
  endFrame?: string;
  sourceVideoId?: string;
  videoReferences?: string[];
  audioReferences?: string[];
}

export interface ImageGenerationPayload extends BaseGenerationPayload {
  maximumImageCredits?: number;
  brandLayer?: GenerationBrandLayerRequest;
  crunQuoteId?: string;
  crunControls?: CrunImageQuoteControls;
  resolution?: string;
  aspectRatio?: string;
  format: IngredientFormat;
  quality?: string;
}

export interface MusicGenerationPayload {
  outputs: number;
  text: string;
  model?: string;
  autoSelectModel?: boolean;
  harness?: boolean;
  prioritize?: RouterPriority;
  duration?: number;
  instrumental?: boolean;
  lyrics?: string;
  label: string;
  folder?: string;
  /** Genre/style descriptors folded into the prompt server-side. */
  style?: string;
}

export interface AvatarGenerationPayload {
  voiceId?: string;
  avatarId?: string;
  photoUrl?: string;
  text: string;
  speech: string;
}

export interface GenerationResponse extends IIngredient {
  pendingIngredientIds?: string[];
}

export type SocketResult = string | { id?: string };
