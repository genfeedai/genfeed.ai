import {
  Brand,
  type BrandDocument,
} from '@api/collections/brands/schemas/brand.schema';
import { BaseEntity } from '@api/entities/base.entity';

export class BrandEntity extends BaseEntity implements Brand {
  brandOsRevisionVersion!: number;
  declare readonly id: string;
  declare readonly userId: string;
  declare readonly organizationId: string;
  declare readonly voiceIngredientId: string | null;
  declare readonly musicIngredientId: string | null;
  declare readonly isDefault: boolean;
  declare readonly isFleetEnabled: boolean;
  declare readonly isPublicAnalyticsEnabled: boolean;

  declare readonly logo?: string;
  declare readonly banner?: string;

  declare readonly voice?: string;
  declare readonly music?: string;

  declare readonly slug: string;
  declare readonly deletedSlug: BrandDocument['deletedSlug'];
  declare readonly label: string;
  declare readonly description: string;
  declare readonly text: BrandDocument['text']; // system prompt for the brand
  declare readonly fontFamily: BrandDocument['fontFamily'];
  declare readonly watermarkText: BrandDocument['watermarkText'];
  declare readonly watermarkLogoId: BrandDocument['watermarkLogoId'];
  declare readonly watermarkOpacity: BrandDocument['watermarkOpacity'];
  declare readonly watermarkPosition: BrandDocument['watermarkPosition'];
  declare readonly watermarkLightLogoId: BrandDocument['watermarkLightLogoId'];
  declare readonly watermarkLiveLogoId: BrandDocument['watermarkLiveLogoId'];
  declare readonly watermarkSizeRatio: BrandDocument['watermarkSizeRatio'];
  declare readonly watermarkInsetXRatio: BrandDocument['watermarkInsetXRatio'];
  declare readonly watermarkInsetYRatio: BrandDocument['watermarkInsetYRatio'];
  declare readonly endCardAssetId: BrandDocument['endCardAssetId'];
  declare readonly endCardDurationSeconds: BrandDocument['endCardDurationSeconds'];
  declare readonly isEndCardEnabled: BrandDocument['isEndCardEnabled'];
  declare readonly isLutEnabled: BrandDocument['isLutEnabled'];
  declare readonly lutFileName: BrandDocument['lutFileName'];
  declare readonly lutStorageKey: BrandDocument['lutStorageKey'];

  declare readonly primaryColor: BrandDocument['primaryColor'];
  declare readonly secondaryColor: BrandDocument['secondaryColor'];
  declare readonly backgroundColor: BrandDocument['backgroundColor'];
  declare readonly colorPalette: BrandDocument['colorPalette'];
  declare readonly fontRoles: BrandDocument['fontRoles'];
  declare readonly visualDirection: BrandDocument['visualDirection'];

  declare readonly defaultVideoModel: BrandDocument['defaultVideoModel'];
  declare readonly defaultImageModel: BrandDocument['defaultImageModel'];
  declare readonly isPromptEnhancementEnabled: BrandDocument['isPromptEnhancementEnabled'];
  declare readonly defaultImageToVideoModel: BrandDocument['defaultImageToVideoModel'];
  declare readonly defaultMusicModel: BrandDocument['defaultMusicModel'];
  declare readonly defaultCopywritingModel: BrandDocument['defaultCopywritingModel'];
  declare readonly defaultRewritingModel: BrandDocument['defaultRewritingModel'];
  declare readonly defaultImageEditModel: BrandDocument['defaultImageEditModel'];
  declare readonly defaultVoiceModel: BrandDocument['defaultVoiceModel'];

  declare readonly referenceImages: BrandDocument['referenceImages'];
  declare readonly agentConfig: BrandDocument['agentConfig'];

  scope!: BrandDocument['scope'];

  // Indicates if the brand is active and should be billed monthly
  isActive!: boolean;
  declare readonly isHighlighted: boolean;
  declare readonly profileViewCount: BrandDocument['profileViewCount'];
}
