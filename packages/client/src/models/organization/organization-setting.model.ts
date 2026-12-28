import { BaseEntity } from '@genfeedai/client/models/base/base-entity.model';
import type { VoiceProvider } from '@genfeedai/contracts';
import type {
  IOnboardingJourneyMissionState,
  IOrganizationSetting,
} from '@genfeedai/contracts/interfaces';

export class OrganizationSetting
  extends BaseEntity
  implements IOrganizationSetting
{
  declare public isWhitelabelEnabled: boolean;
  declare public isVoiceControlEnabled: boolean;

  declare public isNotificationsDiscordEnabled: boolean;
  declare public isNotificationsTelegramEnabled: boolean;
  declare public isNotificationsEmailEnabled: boolean;

  declare public isWatermarkEnabled: boolean;
  declare public isVerifyScriptEnabled: boolean;
  declare public isVerifyIngredientEnabled: boolean;
  declare public isVerifyVideoEnabled: boolean;

  declare public isGenerateVideosEnabled: boolean;
  declare public isGenerateArticlesEnabled: boolean;
  declare public isGenerateImagesEnabled: boolean;
  declare public isGenerateMusicEnabled: boolean;
  declare public isAutoEvaluateEnabled: boolean;
  declare public isBreakoutResponsesEnabled?: boolean;
  declare public isBreakoutAutoPublishEnabled?: boolean;
  declare public isBreakoutRepurposeDraftsEnabled?: boolean;
  declare public isBrandVisionChecksEnabled?: boolean;
  declare public isLinkTrackingEnabled?: boolean;
  declare public isMcpApprovalRequired?: boolean;
  declare public isMarketplaceMemberPurchaseEnabled?: boolean;
  declare public isFleetNsfwVisible: boolean;

  declare public isWebhookEnabled: boolean;
  declare public webhookEndpoint?: string;
  declare public webhookSecret?: string;
  declare public readonly hasWebhookSecret?: boolean;
  declare public webhookEventTypes?: string[];
  declare public webhookDeliveryStatus?: IOrganizationSetting['webhookDeliveryStatus'];

  declare public seatsLimit: number;
  declare public brandsLimit: number;

  declare public timezone?: string;

  declare public quotaYoutube?: number;
  declare public quotaTiktok?: number;
  declare public quotaTwitter?: number;
  declare public quotaInstagram?: number;

  declare public moduleOverrides?: IOrganizationSetting['moduleOverrides'];
  declare public releasedItemIds?: IOrganizationSetting['releasedItemIds'];
  declare public isStorageRetentionExempt?: boolean;
  declare public readonly hasOrganizationBilling?: boolean;
  declare public readonly hasPaidModuleSubscription?: boolean | null;
  declare public readonly hasPurchasedCredits?: boolean | null;
  declare public readonly publishingQuotaTier?: IOrganizationSetting['publishingQuotaTier'];
  declare public enabledModelIds?: string[];
  declare public defaultAvatarPhotoUrl?: string | null;
  declare public defaultVoiceId?: string | null;
  declare public defaultVoiceProvider?: VoiceProvider | null;
  declare public defaultCopywritingModel?: string | null;
  declare public defaultRewritingModel?: string | null;
  declare public defaultImageModel?: string | null;
  declare public defaultImageEditModel?: string | null;
  declare public defaultImageToVideoModel?: string | null;
  declare public defaultVideoModel?: string | null;
  declare public defaultVoiceModel?: string | null;
  declare public defaultModel?: string;
  declare public defaultModelReview?: string;
  declare public defaultModelUpdate?: string;
  declare public defaultVoiceRef?: {
    source: 'catalog' | 'cloned';
    provider?: VoiceProvider;
    internalVoiceId?: string;
    externalVoiceId?: string;
    label?: string;
    preview?: string | null;
  } | null;
  declare public isByokEnabled?: boolean;
  declare public readonly hasByokKeys?: boolean;
  declare public readonly hasByokOpenrouterApiKey?: boolean;
  declare public onboardingJourneyMissions?: IOnboardingJourneyMissionState[];
  declare public onboardingJourneyCompletedAt?: string | Date | null;

  constructor(data: Partial<IOrganizationSetting> = {}) {
    super(data);
  }
}
