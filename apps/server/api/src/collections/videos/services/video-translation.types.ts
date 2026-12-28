import type { GenerationBillingRequest } from '@api/collections/credits/services/generation-billing.service';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import type { AvatarGenerationFunding } from '@api/collections/videos/services/avatar-video-generation.types';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import type { IngredientRelationKind } from '@genfeedai/contracts';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';

/** The processing child video a translation creates, before serialization. */
export type TranslatedVideo = Awaited<
  ReturnType<SharedService['createMediaDocuments']>
>['ingredientData'];

export interface VideoTranslationRequest {
  /** Same key and languages return the first result instead of new jobs. */
  idempotencyKey?: string;
  languages: readonly ContentLanguage[];
  /** The price the caller accepted per language; a higher one is refused. */
  maximumCredits?: number;
  /** How the translated video relates to its source; its next version by default. */
  relationKind?: IngredientRelationKind;
}

export interface VideoTranslationResult {
  /**
   * Started videos whose submission got no answer. The provider may have the
   * job, so they must not be sent again.
   */
  unconfirmedIds: string[];
  videos: TranslatedVideo[];
}

export interface VideoTranslationSource {
  relationKind: IngredientRelationKind;
  apiKey: string;
  isByok: boolean;
  video: IngredientDocument;
  videoId: string;
  videoUrl: string;
}

export interface FundedVideoTranslation {
  funding: AvatarGenerationFunding;
  language: ContentLanguage;
  request: GenerationBillingRequest;
}
