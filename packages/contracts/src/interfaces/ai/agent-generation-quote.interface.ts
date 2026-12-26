import type { RouterPriority } from '../..';
import type { ImageEditSize } from '../../constants/image-edit-sizes.constant';
import type { GenerationExecutionDimensions } from '../billing/generation-credit-calculation.interface';

/**
 * `POST /router/estimate-generation-credits` request (#4672 Manual-mode
 * review card, #4813 billing parity). `organizationId` is never sent — the
 * server derives it from the authenticated user.
 */
export interface AgentGenerationQuoteRequest {
  /** Aspect ratio the Agent request will execute with; drives dimensions. */
  aspectRatio?: string;
  /** Auto was picked: the router chooses and saved default models are passed over. */
  autoSelectModel?: boolean;
  /** Brand whose saved default models apply when no model is named. */
  brandId?: string;
  category: 'image' | 'image-edit' | 'music' | 'video';
  duration?: number;
  /** The request starts from an image, which Auto picks a model for; the quote is not priced on it. */
  hasImageInput?: boolean;
  /** Video audio toggle; admission prices it as the `audio` selector. */
  isAudioEnabled?: boolean;
  /** Executed pixel height; pair with `width` to quote exact dimensions. */
  height?: number;
  modelKey?: string;
  outputs?: number;
  prioritize?: RouterPriority;
  /** Required when the router must pick an image or video model (Auto, or nothing saved). */
  prompt?: string;
  quality?: string;
  /** Source URLs already selected by the caller; quoting never fetches them. */
  referenceUrls?: string[];
  editSize?: ImageEditSize;
  /** The clip has an end frame, so Auto picks a model that takes one. */
  requiresEndFrame?: boolean;
  resolution?: string;
  /** Words spoken in the clip, so Auto picks a model with sound. */
  speech?: string;
  /** Executed pixel width; pair with `height` to quote exact dimensions. */
  width?: number;
}

/** Server-side quote input: the request plus the authenticated organization. */
export interface AgentGenerationQuoteInput extends AgentGenerationQuoteRequest {
  organizationId: string;
  /**
   * Whose own default model applies when the request names none. Left out for
   * scheduled and shared quotes, which follow the brand.
   */
  userId?: string;
  /**
   * The conversation the request belongs to. What was picked there applies
   * when the request names no model.
   */
  threadId?: string;
  /** Authorized compiled edit input, supplied only by server-side consent preparation. */
  preparedVideo?: {
    providerInput: Record<string, unknown>;
    inputDuration: number;
  };
  /**
   * Pixel size a server-side caller will execute with (e.g. batch idea
   * generation at 1080×1920). Quotes exactly that instead of the Agent
   * aspect-ratio table, so the quote matches the charge.
   */
  dimensions?: GenerationExecutionDimensions;
}

/** Why the server could not quote a generation. Codes only, never provider data. */
export enum AgentGenerationQuoteUnavailableReason {
  /** The quote failed unexpectedly; the failure is logged server-side. */
  ERROR = 'ERROR',
  /** No prompt or model was given, so nothing can be priced or routed. */
  INSUFFICIENT_INPUT = 'INSUFFICIENT_INPUT',
  /** A setting the model's price depends on is missing or unsupported. */
  MISSING_SETTING = 'MISSING_SETTING',
  /** The model is not enabled, active or supported for this organization. */
  MODEL_UNAVAILABLE = 'MODEL_UNAVAILABLE',
  /** The model exists but admission cannot resolve an exact tariff for it. */
  PRICING_UNRESOLVED = 'PRICING_UNRESOLVED',
}

export interface AgentGenerationQuote {
  estimatedCredits?: number;
  maximumCredits?: number;
  /** `null` when unavailable; generation requires an available finite quote. */
  credits: number | null;
  isAvailable: boolean;
  /**
   * Concrete validated model. An unavailable quote names it only when the
   * organization's own enabled model has no confirmed price, so the caller can
   * say which model to change; it never discloses any other key.
   */
  modelKey: string | null;
  /**
   * One fixed sentence naming the setting that blocked the quote, written by
   * the server and never built from provider data or caller text.
   */
  unavailableDetail?: string;
  /** Set whenever `isAvailable` is false. */
  unavailableReason?: AgentGenerationQuoteUnavailableReason;
}

export type AgentGenerationQuoteStatus = 'available' | 'error';

/** Client-held quote bound to the request fingerprint version it answered. */
export interface AgentGenerationQuoteState extends AgentGenerationQuote {
  status: AgentGenerationQuoteStatus;
  version: number;
}
