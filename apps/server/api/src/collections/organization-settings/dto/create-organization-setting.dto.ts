import {
  AGENT_POLICY_QUALITY_TIERS,
  type AgentPolicyQualityTier,
} from '@api/collections/organization-settings/schemas/organization-setting.schema';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { IsOrganizationModuleOverrides } from '@api/helpers/validation/organization-module-overrides.validator';
import { DefaultAvatarRefDto } from '@api/shared/default-avatar-ref/default-avatar-ref.dto';
import { DefaultVoiceRefDto } from '@api/shared/default-voice-ref/default-voice-ref.dto';
import { AgentAutonomyMode, AgentReplyStyle } from '@genfeedai/contracts';
import {
  ORGANIZATION_WEBHOOK_EVENT_TYPES,
  type OrganizationWebhookEventType,
} from '@genfeedai/contracts/api-types/contracts/webhook-events.contract';
import type {
  OrganizationModuleOverrides,
  ReleaseItemId,
} from '@genfeedai/contracts/constants';
import {
  DEFAULT_LOCALE,
  PUBLISHING_QUOTA_MAX,
  RELEASE_ITEM_IDS,
  SUPPORTED_LOCALES,
} from '@genfeedai/contracts/constants';
import {
  ONBOARDING_JOURNEY_MISSIONS,
  type OnboardingJourneyMissionId,
} from '@genfeedai/contracts/types';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Allow,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class AgentCreditGovernanceDto {
  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: true,
    description: 'Whether autonomous agents spend from the pooled org balance',
    required: false,
  })
  readonly useOrganizationPool?: boolean;

  @IsNumber()
  @Min(0)
  @IsOptional()
  @ApiProperty({
    description:
      'Optional per-brand daily cap enforced against the pooled org balance',
    nullable: true,
    required: false,
    type: Number,
  })
  readonly brandDailyCreditCap?: number | null;

  @IsNumber()
  @Min(0)
  @IsOptional()
  @ApiProperty({
    description:
      'Optional per-agent daily cap enforced against the pooled org balance',
    nullable: true,
    required: false,
    type: Number,
  })
  readonly agentDailyCreditCap?: number | null;
}

export class AgentPolicyDto {
  @IsIn(AGENT_POLICY_QUALITY_TIERS)
  @IsOptional()
  @ApiProperty({
    default: 'balanced',
    description: 'Default quality tier for autonomous agent execution',
    enum: AGENT_POLICY_QUALITY_TIERS,
    required: false,
  })
  readonly qualityTierDefault?: AgentPolicyQualityTier;

  @IsEnum(AgentAutonomyMode)
  @IsOptional()
  @ApiProperty({
    default: AgentAutonomyMode.SUPERVISED,
    description: 'Default autonomy mode for autonomous agents',
    enum: AgentAutonomyMode,
    required: false,
  })
  readonly autonomyDefault?: AgentAutonomyMode;

  @ValidateNested()
  @Type(() => AgentCreditGovernanceDto)
  @IsOptional()
  @ApiProperty({
    description: 'Credit governance defaults for autonomous agents',
    required: false,
    type: AgentCreditGovernanceDto,
  })
  readonly creditGovernance?: AgentCreditGovernanceDto;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Optional advanced override for the planner/thinking model',
    nullable: true,
    required: false,
    type: String,
  })
  readonly thinkingModelOverride?: string | null;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Optional advanced override for generation model selection',
    nullable: true,
    required: false,
    type: String,
  })
  readonly generationModelOverride?: string | null;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Optional advanced override for review model selection',
    nullable: true,
    required: false,
    type: String,
  })
  readonly reviewModelOverride?: string | null;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description: 'Whether raw model override controls are exposed',
    required: false,
  })
  readonly allowAdvancedOverrides?: boolean;
}

export class OnboardingJourneyMissionStateDto {
  @IsString()
  @ValidateIf((_, value) =>
    ONBOARDING_JOURNEY_MISSIONS.some((mission) => mission.id === value),
  )
  @ApiProperty({
    enum: ONBOARDING_JOURNEY_MISSIONS.map((mission) => mission.id),
    required: true,
  })
  readonly id!: OnboardingJourneyMissionId;

  @IsBoolean()
  @ApiProperty({ required: true })
  readonly isCompleted!: boolean;

  @IsBoolean()
  @ApiProperty({ required: true })
  readonly rewardClaimed!: boolean;

  @IsNumber()
  @Min(0)
  @ApiProperty({ required: true })
  readonly rewardCredits!: number;

  @Allow()
  @IsOptional()
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    required: false,
    type: String,
  })
  readonly completedAt?: Date | string | null;
}

export class CreateOrganizationSettingDto {
  @IsOrganizationModuleOverrides()
  @ValidateIf((_, value) => value !== undefined)
  @ApiProperty({
    required: false,
    type: Object,
    description:
      'Organization module preferences. Only owners and admins may update them.',
  })
  readonly moduleOverrides?: OrganizationModuleOverrides;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    required: false,
    description:
      'Release preview. Only platform admins may change it; on cloud it lets modules not yet released in Admin → Flags admit new work.',
  })
  readonly isReleasePreviewEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    required: false,
    description:
      "Storage retention exemption. Only platform admins may change it; the video retention sweep never deletes this organization's files.",
  })
  readonly isStorageRetentionExempt?: boolean;

  @IsArray()
  @ArrayUnique()
  @IsIn(RELEASE_ITEM_IDS, { each: true })
  @IsOptional()
  @ApiProperty({
    required: false,
    type: [String],
    description:
      'Release items opened for this organization alone. Only platform admins may change it; on cloud each listed item admits new work without a platform-wide release in Admin → Flags.',
  })
  readonly releasedItemIds?: ReleaseItemId[];

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'Own-account breakout responses (#6526). Off by default; owners and admins may change it.',
    required: false,
  })
  readonly isBreakoutResponsesEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'Lets a breakout response that passed every check schedule itself (#6526). Off by default; owners and admins may change it.',
    required: false,
  })
  readonly isBreakoutAutoPublishEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      "Saves a detected own-account breakout as draft posts for the brand's other connected channels (#13088). Deterministic, never scheduled or published. Off by default; owners and admins may change it.",
    required: false,
  })
  readonly isBreakoutRepurposeDraftsEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: true,
    description:
      'Swaps the links in published posts for tracked short links. On by default; a post can override it.',
    required: false,
  })
  readonly isLinkTrackingEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'Paid provider reading of branded visuals (#6727). Off by default; owners and admins may change it.',
    required: false,
  })
  readonly isBrandVisionChecksEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'Whether MCP requests that spend credits wait in the approvals queue. Off by default; owners and admins may turn it on, and a member skips the queue only when their own setting is off too.',
    required: false,
  })
  readonly isMcpApprovalRequired?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({ default: false, required: false })
  readonly isMarketplaceMemberPurchaseEnabled?: boolean;

  @ValidateNested({ each: true })
  @Type(() => OnboardingJourneyMissionStateDto)
  @IsOptional()
  @ApiProperty({
    description:
      'Tracked onboarding journey mission state for the organization',
    isArray: true,
    required: false,
    type: () => OnboardingJourneyMissionStateDto,
  })
  readonly onboardingJourneyMissions?: OnboardingJourneyMissionStateDto[];

  @Allow()
  @IsOptional()
  @ApiProperty({
    description: 'Timestamp when the onboarding journey was fully completed',
    format: 'date-time',
    nullable: true,
    required: false,
    type: String,
  })
  readonly onboardingJourneyCompletedAt?: Date | string | null;

  @IsEntityId()
  @ApiProperty({ required: true })
  readonly organizationId!: string;

  @IsBoolean()
  @ApiProperty({ default: false, required: true })
  readonly isWhitelabelEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({ default: false, required: true })
  readonly isVoiceControlEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: false,
    description: 'Whether Discord notifications are enabled',
    required: true,
  })
  readonly isNotificationsDiscordEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: false,
    description: 'Whether Telegram notifications are enabled',
    required: true,
  })
  readonly isNotificationsTelegramEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: true,
    description: 'Whether email notifications are enabled',
    required: true,
  })
  readonly isNotificationsEmailEnabled!: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'Whether NSFW fleet assets can be revealed in brand-scoped library surfaces',
    required: false,
  })
  readonly isFleetNsfwVisible?: boolean;

  @IsBoolean()
  @ApiProperty({
    default: true,
    description: 'Whether watermarks are enabled on generated content',
    required: true,
  })
  readonly isWatermarkEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: true,
    description:
      'Check each script Genfeed writes against the request and the brand rules, at no cost to the organization',
    required: true,
  })
  readonly isVerifyScriptEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: true,
    description:
      'Whether each generated image, voice and clip is checked: it opens, it is not blank, black, silent or frozen, its shape and length match the request, and a voice says its script. Genfeed pays for the check',
    required: true,
  })
  readonly isVerifyIngredientEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: true,
    description:
      'Whether each finished video is checked: it plays without faults and has every planned shot in order, its sound and its captions. The check is free',
    required: true,
  })
  readonly isVerifyVideoEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: true,
    description: 'Whether video generation is enabled',
    required: true,
  })
  readonly isGenerateVideosEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: false,
    description: 'Whether article generation is enabled',
    required: true,
  })
  readonly isGenerateArticlesEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: true,
    description: 'Whether image generation is enabled',
    required: true,
  })
  readonly isGenerateImagesEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: true,
    description: 'Whether music generation is enabled',
    required: true,
  })
  readonly isGenerateMusicEnabled!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: false,
    description:
      'Whether generated images and videos are scored by an AI model after generation. The organization pays credits for the tokens each score uses',
    required: true,
  })
  readonly isAutoEvaluateEnabled!: boolean;

  @IsNumber()
  @IsOptional()
  @Min(0)
  @ApiProperty({ default: 3, required: false })
  readonly seatsLimit?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  @ApiProperty({ default: 5, required: false })
  readonly brandsLimit?: number;

  @IsInt()
  @Min(0)
  @Max(PUBLISHING_QUOTA_MAX)
  @IsOptional()
  @ApiProperty({
    default: 5,
    description:
      'Daily cap on published YouTube posts per connected account. Cloud holds it to what the organization has paid. 0 = no cap, self-hosted only.',
    maximum: PUBLISHING_QUOTA_MAX,
    minimum: 0,
    required: false,
    type: Number,
  })
  readonly quotaYoutube?: number;

  @IsInt()
  @Min(0)
  @Max(PUBLISHING_QUOTA_MAX)
  @IsOptional()
  @ApiProperty({
    default: 1,
    description:
      'Daily cap on published TikTok posts per connected account. Cloud holds it to what the organization has paid. 0 = no cap, self-hosted only.',
    maximum: PUBLISHING_QUOTA_MAX,
    minimum: 0,
    required: false,
    type: Number,
  })
  readonly quotaTiktok?: number;

  @IsInt()
  @Min(0)
  @Max(PUBLISHING_QUOTA_MAX)
  @IsOptional()
  @ApiProperty({
    default: 15,
    description:
      'Daily cap on published X (Twitter) posts per connected account. A thread counts as one post. Cloud holds it to what the organization has paid. 0 = no cap, self-hosted only.',
    maximum: PUBLISHING_QUOTA_MAX,
    minimum: 0,
    required: false,
    type: Number,
  })
  readonly quotaTwitter?: number;

  @IsInt()
  @Min(0)
  @Max(PUBLISHING_QUOTA_MAX)
  @IsOptional()
  @ApiProperty({
    default: 5,
    description:
      'Daily cap on published Instagram posts per connected account. Cloud holds it to what the organization has paid. 0 = no cap, self-hosted only.',
    maximum: PUBLISHING_QUOTA_MAX,
    minimum: 0,
    required: false,
    type: Number,
  })
  readonly quotaInstagram?: number;

  @IsString()
  @IsOptional()
  @ApiProperty({
    default: 'UTC',
    description:
      'Organization timezone for scheduling (e.g., America/New_York, Europe/Paris)',
    required: false,
  })
  readonly timezone?: string;

  @IsIn(SUPPORTED_LOCALES)
  @IsOptional()
  @ApiProperty({
    default: DEFAULT_LOCALE,
    description:
      'Locale applied to members who have not chosen one of their own',
    enum: SUPPORTED_LOCALES,
    required: false,
  })
  readonly defaultLocale?: string;

  @IsBoolean()
  @ApiProperty({
    default: false,
    description: 'Whether webhooks are enabled',
    required: true,
  })
  readonly isWebhookEnabled!: boolean;

  @IsString()
  @IsUrl()
  @IsOptional()
  @ApiProperty({
    description: 'Webhook endpoint URL',
    required: false,
  })
  readonly webhookEndpoint?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Webhook secret for signature verification',
    required: false,
  })
  readonly webhookSecret?: string;

  @IsArray()
  @ArrayUnique()
  @IsOptional()
  @IsIn(ORGANIZATION_WEBHOOK_EVENT_TYPES, { each: true })
  @ApiProperty({
    description:
      'Optional webhook event filter. Empty means every webhook event is delivered.',
    enum: ORGANIZATION_WEBHOOK_EVENT_TYPES,
    isArray: true,
    required: false,
  })
  readonly webhookEventTypes?: OrganizationWebhookEventType[];

  @IsString()
  @IsOptional()
  @ApiProperty({
    description:
      'Subscription tier for the organization (free, creator, pro, scale, enterprise)',
    required: false,
  })
  readonly subscriptionTier?: string;

  @IsEnum(AgentReplyStyle)
  @IsOptional()
  @ApiProperty({
    default: AgentReplyStyle.CONCISE,
    description: 'Agent reply style preference',
    enum: AgentReplyStyle,
    required: false,
  })
  readonly agentReplyStyle?: AgentReplyStyle;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'Whether BYOK (Bring Your Own Key) mode is enabled for AI providers',
    required: false,
  })
  readonly isByokEnabled?: boolean;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'User-provided OpenRouter API key (encrypted at rest)',
    required: false,
  })
  readonly byokOpenrouterApiKey?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Default avatar photo URL for identity generation',
    required: false,
  })
  readonly defaultAvatarPhotoUrl?: string;

  @IsEntityId()
  @IsOptional()
  @ApiProperty({
    description: 'Default avatar ingredient ID for identity generation',
    required: false,
  })
  readonly defaultAvatarIngredientId?: string;

  @IsEntityId()
  @IsOptional()
  @ApiProperty({
    description: 'Default cloned voice ingredient ID for identity generation',
    required: false,
  })
  readonly defaultVoiceId?: string;

  @ValidateNested()
  @Type(() => DefaultVoiceRefDto)
  @IsOptional()
  @ApiProperty({
    description:
      'Provider-aware default voice reference for identity generation',
    required: false,
    type: DefaultVoiceRefDto,
  })
  readonly defaultVoiceRef?: DefaultVoiceRefDto;

  @ValidateNested()
  @Type(() => DefaultAvatarRefDto)
  @IsOptional()
  @ApiProperty({ type: DefaultAvatarRefDto, required: false, nullable: true })
  readonly defaultAvatarRef?: DefaultAvatarRefDto | null;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Default voice provider for identity generation',
    required: false,
  })
  readonly defaultVoiceProvider?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Default text model for article generation',
    required: false,
  })
  readonly defaultModel?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Default text model for article review',
    required: false,
  })
  readonly defaultModelReview?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Default text model for article revision/update',
    required: false,
  })
  readonly defaultModelUpdate?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Default image generation model for the organization',
    required: false,
  })
  readonly defaultImageModel?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Default video generation model for the organization',
    required: false,
  })
  readonly defaultVideoModel?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Default image-to-video generation model for the organization',
    required: false,
  })
  readonly defaultImageToVideoModel?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Default music generation model for the organization',
    required: false,
  })
  readonly defaultMusicModel?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Text model that writes new copy for the organization',
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultCopywritingModel?: string | null;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Text model that rewrites existing copy for the organization',
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultRewritingModel?: string | null;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description:
      'Image model that changes an existing image for the organization',
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultImageEditModel?: string | null;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Speech model that speaks for the organization',
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultVoiceModel?: string | null;

  @ValidateNested()
  @Type(() => AgentPolicyDto)
  @IsOptional()
  @ApiProperty({
    description: 'Default autonomous agent policy for the organization',
    required: false,
    type: AgentPolicyDto,
  })
  readonly agentPolicy?: AgentPolicyDto;
}
