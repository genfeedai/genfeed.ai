import type { resolveEffectiveBrandAgentConfig } from '@api/collections/brands/utils/brand-agent-config-resolution.util';
import type { GenerationBillingRequest } from '@api/collections/credits/services/generation-billing.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { VoiceDocument } from '@api/collections/voices/schemas/voice.schema';
import type { SpeechWordTiming } from '@api/services/integrations/elevenlabs/elevenlabs-word-timings.util';
import type { HeyGenAvatarFit } from '@api/services/integrations/heygen/helpers/heygen-avatar-engine';
import type {
  HeyGenAvatarCandidate,
  ResolvedHeyGenConnection,
} from '@api/services/integrations/heygen/heygen-identity.types';
import type { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import type { DefaultVoiceRef } from '@api/shared/default-voice-ref/default-voice-ref.schema';
import type { RouterPriority, VoiceProvider } from '@genfeedai/contracts';
import type {
  AvatarVideoAspectRatio,
  HeyGenAvatar6Resolution,
  HeyGenAvatarEngine,
} from '@genfeedai/contracts/constants';
import type {
  HeyGenAvatarMotion,
  HeyGenAvatarRef,
  ModelBillableQuoteSnapshot,
} from '@genfeedai/contracts/interfaces';
import type { HttpException } from '@nestjs/common';

export interface AvatarVideoGenerationContext {
  /** The brands a limited API key may use; unset for every other caller. */
  allowedBrandIds?: readonly string[];
  organizationId: string;
  userId: string;
  brandId?: string;
  /**
   * The conversation the render belongs to. What was picked there applies when
   * the request names no engine.
   */
  threadId?: string;
  /**
   * The caller's own run-level billing (remix run, batch project) already pays
   * for this generation, so the service must not hold credits for it.
   */
  settleCreditsExternally?: boolean;
  /**
   * The HTTP or agent request whose credits guard reserved this generation.
   * When it holds platform credits, the accepted output is bound to that hold;
   * otherwise the service opens its own.
   */
  request?: GenerationBillingRequest;
}

export interface AvatarVideoGenerationParams {
  text: string;
  useIdentity?: boolean;
  photoUrl?: string;
  photoIngredientId?: string;
  audioUrl?: string;
  clonedVoiceId?: string;
  elevenlabsVoiceId?: string;
  heygenVoiceId?: string;
  avatarId?: string;
  avatarRef?: HeyGenAvatarCandidate;
  voiceRef?: DefaultVoiceRef;
  audioIngredientId?: string;
  voiceProvider?: string;
  aspectRatio?: AvatarVideoAspectRatio;
  fit?: HeyGenAvatarFit;
  /** Avatar 6 output resolution; omitted renders at HeyGen's 1080p default. */
  resolution?: HeyGenAvatar6Resolution;
  /** Avatar 6 motion direction; routes to an Avatar 6 engine when set. */
  motion?: HeyGenAvatarMotion;
  /** Explicit engine model; omitted or auto routes among the look's engines. */
  model?: string;
  autoSelectModel?: boolean;
  prioritize?: RouterPriority;
}

export interface AvatarVideoGenerationResult {
  ingredientId: string;
  externalId: string;
  status: 'processing';
}

export interface AvatarGenerationPrice {
  billingMode: 'byok' | 'platform';
  credits: number;
  /** The catalog row the render is priced and recorded as. */
  modelKey: string;
  /**
   * The frozen per-second admission quote. A caller that holds the credits
   * itself stores it on its hold so settlement re-prices the real clip.
   */
  durationQuote?: AvatarDurationQuote;
}

/** The engine model chosen for a render and the look evidence that prices it. */
export interface AvatarModelSelection {
  modelKey: string;
  /** Set for an engine row; photo animation is priced on `heygen/avatar`. */
  engine?: HeyGenAvatarEngine;
  avatarType?: string;
  /** The Avatar 6 output resolution the render is priced and sent at. */
  resolution?: HeyGenAvatar6Resolution;
}

/**
 * The admission estimate for a per-second avatar render. The frozen quote is
 * re-priced at the clip duration HeyGen returns, so the hold settles to the
 * real length (refund or top-up).
 */
export interface AvatarDurationQuote {
  estimatedSeconds: number;
  snapshot: ModelBillableQuoteSnapshot;
}

export interface AvatarRenderQuote {
  credits: number;
  durationQuote?: AvatarDurationQuote;
}

export interface AvatarGenerationFunding extends AvatarGenerationPrice {
  engine?: HeyGenAvatarEngine;
  resolution?: HeyGenAvatar6Resolution;
  heygenApiKey?: string;
  elevenLabsApiKey?: string;
}

export interface ResolvedIdentity {
  avatarRef?: HeyGenAvatarRef;
  heygenConnection?: ResolvedHeyGenConnection;
  voiceRef?: DefaultVoiceRef;
  audioIngredientId?: string;
  audioUrl?: string;
  elevenlabsVoiceId?: string;
  heygenVoiceId?: string;
  photoIngredientId?: string;
  photoUrl?: string;
  savedVoice?: ResolvableVoiceDocument;
  /** Word times of the saved narration in `audioUrl`, when known. */
  wordTimings?: SpeechWordTiming[];
}

export type ResolvableVoiceDocument = Pick<
  VoiceDocument,
  'externalVoiceId' | 'sampleAudioUrl'
> & {
  voiceProvider?: VoiceProvider | string | null;
};

export interface ResolvedAudioSource {
  audioDuration: number;
  audioUrl?: string;
  heygenVoiceId?: string;
  /** Known only for speech ElevenLabs generated. */
  wordTimings?: SpeechWordTiming[];
}

export type AvatarIdentityDefaults = ReturnType<
  typeof resolveEffectiveBrandAgentConfig
>['identityDefaults']['brand'];
export interface AvatarIdentityResolutionDependencies {
  orgSettingsService: Pick<OrganizationSettingsService, 'findOne'>;
  findVoiceById: (
    voiceId: string,
    organizationId: string,
  ) => Promise<VoiceDocument | null>;
  resolveSavedVoiceRef: (
    ref: DefaultVoiceRef,
    organizationId: string,
    text: string,
    freshSelection?: boolean,
  ) => Promise<ResolvedIdentity>;
  resolveVoiceLookup: (voice: ResolvableVoiceDocument) => ResolvedIdentity;
  hasUsableVoiceSource: (identity: ResolvedIdentity) => boolean;
  invalidSavedVoiceException: () => HttpException;
}

export type AvatarVideoSpeechInput = Parameters<
  HeyGenService['generateNativeAvatarVideo']
>[2];
