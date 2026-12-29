import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import type { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import type { ModelCategory, ModelProvider } from '@genfeedai/contracts';
import type { ModelBillableQuoteSnapshot } from '@genfeedai/contracts/interfaces';

/**
 * Provider identifiers a music generation adapter can claim. Kept as a plain
 * union (not `ModelProvider`) so a future direct integration that has no
 * shared-provider enum member (e.g. Mureka) can still register cleanly.
 */
export type MusicGenerationProvider = 'replicate' | 'fal' | 'mureka';

export interface MusicGenerationProviderRequest {
  /**
   * The organization's own key for the resolved provider (BYOK). Omitted, the
   * adapter runs on the platform's credentials.
   */
  apiKeyOverride?: string;
  organizationId?: string;
  quote?: Pick<
    ModelBillableQuoteSnapshot,
    'modelKey' | 'routedDispatch' | 'rateVersion'
  >;
  /** Validated provider input on the quoted music route. */
  preparedInput?: Record<string, unknown>;
  /** Full DTO so adapters can read provider-specific optional params. */
  createMusicDto: CreateMusicDto;
  duration?: number;
  model: string;
  modelCategory: ModelCategory;
  /** The registry row's execution identifier — never a hardcoded constant. */
  modelEndpoint: string;
  modelProvider: ModelProvider | string;
  outputs: number;
  prompt: string;
  seed: number;
}

export interface MusicGenerationProviderResult {
  externalId: string;
  /** Set when an offer selected the execution provider. */
  provider?: MusicGenerationProvider;
  /**
   * Present only for providers that complete synchronously (fal, Mureka —
   * both poll to completion inside their own adapter). Replicate stays
   * async: no `outputUrl`, and the Replicate webhook finalizes the
   * ingredient later. When set, the caller finalizes the ingredient
   * immediately instead of waiting for a webhook that will never arrive.
   */
  outputUrl?: string;
}

/** The provider-facing request shape known before any job is created. */
export interface MusicGenerationPreflightRequest {
  instrumental: boolean;
  lyrics?: string;
  modelEndpoint: string;
  prompt: string;
}

export interface MusicGenerationProviderAdapter {
  readonly provider: MusicGenerationProvider;
  /**
   * Reject a request the provider is known to refuse, before any prompt or
   * ingredient document exists. Adapters without extra limits omit it.
   */
  assertSupported?(request: MusicGenerationPreflightRequest): void;
  /**
   * Longest prompt that still fits beside the lyrics this provider sends in the
   * same text. Adapters without a documented limit omit it.
   */
  maxPromptLength?(
    request: Omit<MusicGenerationPreflightRequest, 'prompt'>,
  ): number | undefined;
  generate(
    request: MusicGenerationProviderRequest,
  ): Promise<MusicGenerationProviderResult>;
  supports(model: string, provider?: ModelProvider | string): boolean;
}

/** Input to `MusicGenerationService.resolveMusicModel`. */
export interface MusicModelResolutionRequest {
  /** Brand whose saved `defaultMusicModel` is tried first. */
  brandId?: string;
  /**
   * A model the caller named explicitly. It stays strict: an inactive,
   * retired, or wrong-category key is rejected, never swapped.
   */
  explicitModel?: string;
  organizationId: string;
}

/** An executable music registry row and the key that resolved to it. */
export interface ResolvedMusicModel {
  model: string;
  modelDocument: ModelDocument;
}
