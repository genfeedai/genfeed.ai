import type { GenerationBillingRequest } from '@api/collections/credits/services/generation-billing.service';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import type { AvatarGenerationFunding } from '@api/collections/videos/services/avatar-video-generation.types';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';

/** The processing child video a translation creates, before serialization. */
export type TranslatedVideo = Awaited<
  ReturnType<SharedService['createMediaDocuments']>
>['ingredientData'];

export interface VideoTranslationSource {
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
