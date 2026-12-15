import { AGENT_STRATEGY_GOAL_PROFILES } from '@api/collections/agent-strategies/schemas/agent-strategy-policy.schema';
import type { AgentPolicyQualityTier } from '@api/collections/organization-settings/schemas/organization-setting.schema';
import {
  MAX_CONFIGURED_SKILL_SLUGS,
  MAX_SKILL_SLUG_LENGTH,
} from '@api/collections/skills/constants/skill-validation.constant';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { AGENT_TYPE_VALUES } from '@api/services/agent-orchestrator/constants/agent-type.constants';
import {
  AgentAutonomyMode,
  AgentRunFrequency,
  AgentType,
  Platform,
} from '@genfeedai/contracts';
import {
  AGENT_VIDEO_PRESETS,
  type AgentVideoPreset,
  MAX_AGENT_VIDEOS_PER_DAY,
} from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
  type ValidationArguments,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

const NON_WHITESPACE_CHAR_PATTERN = /\S/u;

@ValidatorConstraint({ name: 'isScalarWorkflowOverride', async: false })
class IsScalarWorkflowOverrideConstraint
  implements ValidatorConstraintInterface
{
  validate(value: unknown): boolean {
    return (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    );
  }

  defaultMessage(_args: ValidationArguments): string {
    return 'workflowInputOverrides.value must be a string, number, or boolean';
  }
}

/**
 * Closed override for a single workflow inputVariable key.
 * Values are scalars only — never nested objects or free maps.
 */
export class WorkflowInputOverrideDto {
  @IsString()
  @MaxLength(120)
  @ApiProperty({ description: 'Workflow inputVariable key', example: 'cta' })
  key!: string;

  @Validate(IsScalarWorkflowOverrideConstraint)
  @ApiProperty({
    description: 'Scalar override value (string, number, or boolean)',
    example: 'Follow for more',
  })
  value!: string | number | boolean;
}

export class ContentMixConfigDto {
  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Image percentage', required: false })
  imagePercent?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Video percentage', required: false })
  videoPercent?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Carousel percentage', required: false })
  carouselPercent?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Reel percentage', required: false })
  reelPercent?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Story percentage', required: false })
  storyPercent?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  @Max(100)
  @ApiProperty({
    description: 'Share of X text posts written as threads (default 25)',
    required: false,
  })
  threadPercent?: number;
}

export class OpportunitySourcesDto {
  @IsBoolean()
  @IsOptional()
  @ApiProperty({ description: 'Enable trend watcher inputs', required: false })
  trendWatchersEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({ description: 'Enable event-based triggers', required: false })
  eventTriggersEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'Enable evergreen cadence opportunities',
    required: false,
  })
  evergreenCadenceEnabled?: boolean;
}

export class BudgetPolicyCapDto {
  @IsString()
  @ApiProperty({ description: 'Platform or format key', required: true })
  key!: string;

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Credit cap for the key', required: false })
  creditBudget?: number;
}

export class BudgetPolicyDto {
  @IsNumber()
  @IsOptional()
  @ApiProperty({
    description: 'Monthly Genfeed credit budget',
    required: false,
  })
  monthlyCreditBudget?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Reserved budget for trends', required: false })
  reserveTrendBudget?: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BudgetPolicyCapDto)
  @IsOptional()
  @ApiProperty({
    description: 'Per-platform credit caps',
    required: false,
    type: [BudgetPolicyCapDto],
  })
  perPlatformCaps?: BudgetPolicyCapDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BudgetPolicyCapDto)
  @IsOptional()
  @ApiProperty({
    description: 'Per-format credit caps',
    required: false,
    type: [BudgetPolicyCapDto],
  })
  perFormatCaps?: BudgetPolicyCapDto[];

  @IsNumber()
  @IsOptional()
  @ApiProperty({
    description: 'Maximum retries per opportunity',
    required: false,
  })
  maxRetriesPerOpportunity?: number;
}

export class PublishPolicyDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  autoPublishAfterApprovals?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(168)
  reviewTimeoutHours?: number;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({ description: 'Allow auto-publish gating', required: false })
  autoPublishEnabled?: boolean;

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Minimum post score', required: false })
  minPostScore?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Minimum image score', required: false })
  minImageScore?: number;
}

export class ReportingPolicyDto {
  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'Enable daily digest reporting',
    required: false,
  })
  dailyDigestEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'Enable weekly summary reporting',
    required: false,
  })
  weeklySummaryEnabled?: boolean;

  @IsArray()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @IsOptional()
  @ApiProperty({
    description: 'Optional report recipient user IDs',
    required: false,
    type: [String],
  })
  reportRecipientUserIds?: string[];
}

export class RankingPolicyDto {
  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Relevance score weight', required: false })
  relevanceWeight?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Freshness score weight', required: false })
  freshnessWeight?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({
    description: 'Expected traffic score weight',
    required: false,
  })
  expectedTrafficWeight?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({
    description: 'Historical confidence score weight',
    required: false,
  })
  historicalConfidenceWeight?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({
    description: 'Cost efficiency score weight',
    required: false,
  })
  costEfficiencyWeight?: number;
}

export class CreateAgentStrategyDto {
  @IsEntityId()
  @IsOptional()
  @ApiProperty({ description: 'Brand ID', required: false })
  brandId?: string;

  @IsEntityId()
  @IsOptional()
  @ApiProperty({ description: 'Optional linked goal ID', required: false })
  goalId?: string;

  @IsIn(AGENT_TYPE_VALUES)
  @IsOptional()
  @ApiProperty({
    description: 'Agent type (drives tool subset and prompt template)',
    enum: AGENT_TYPE_VALUES,
    required: false,
  })
  agentType?: AgentType;

  @IsEnum(AgentAutonomyMode)
  @IsOptional()
  @ApiProperty({
    description: 'Autonomy mode — supervised requires manual review',
    enum: AgentAutonomyMode,
    required: false,
  })
  autonomyMode?: AgentAutonomyMode;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({ description: 'Whether strategy is active', required: false })
  isActive?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'Whether strategy is enabled (user toggle)',
    required: false,
  })
  isEnabled?: boolean;

  @IsString()
  @ApiProperty({ description: 'Strategy label', required: true })
  label!: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Optional user-facing role label',
    required: false,
  })
  displayRole?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Optional presentation-only team grouping label',
    required: false,
  })
  teamGroup?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Optional presentation-only reporting label',
    required: false,
  })
  reportsToLabel?: string;

  @IsEnum(AGENT_STRATEGY_GOAL_PROFILES)
  @IsOptional()
  @ApiProperty({
    description: 'Primary optimization goal profile',
    enum: AGENT_STRATEGY_GOAL_PROFILES,
    required: false,
  })
  goalProfile?: (typeof AGENT_STRATEGY_GOAL_PROFILES)[number];

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  @ApiProperty({ description: 'Content topics', required: false })
  topics?: string[];

  @IsString()
  @IsOptional()
  @ApiProperty({ description: 'Brand voice description', required: false })
  voice?: string;

  @ValidateNested()
  @Type(() => OpportunitySourcesDto)
  @IsOptional()
  @ApiProperty({
    description: 'Opportunity source controls',
    required: false,
    type: OpportunitySourcesDto,
  })
  opportunitySources?: OpportunitySourcesDto;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Preferred model for this strategy',
    required: false,
  })
  model?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Quality tier override for this strategy',
    enum: ['budget', 'balanced', 'high_quality'],
    required: false,
  })
  qualityTier?: AgentPolicyQualityTier;

  @IsArray()
  @IsEnum(Platform, { each: true })
  @IsOptional()
  @ApiProperty({
    description: 'Target platforms',
    enum: Platform,
    isArray: true,
    required: false,
  })
  platforms?: string[];

  @IsArray()
  @ArrayMaxSize(MAX_CONFIGURED_SKILL_SLUGS)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(MAX_SKILL_SLUG_LENGTH, { each: true })
  @Matches(NON_WHITESPACE_CHAR_PATTERN, {
    each: true,
    message: 'each skill slug must contain a non-whitespace character',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @ApiProperty({
    description: 'Skill slugs assigned to this strategy',
    maxItems: MAX_CONFIGURED_SKILL_SLUGS,
    required: false,
  })
  skillSlugs?: string[];

  @IsString()
  @IsOptional()
  @ApiProperty({
    description:
      'Bound workflow id for deterministic Run Workflow (first-class column).',
    required: false,
  })
  preferredWorkflowId?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description:
      'Seeded template id installed on first Run Workflow when no preferredWorkflowId is set.',
    required: false,
  })
  preferredWorkflowTemplateId?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkflowInputOverrideDto)
  @IsOptional()
  @ApiProperty({
    description:
      'Typed saved slot overrides for the bound workflow (key/value scalars only).',
    required: false,
    type: () => [WorkflowInputOverrideDto],
  })
  workflowInputOverrides?: WorkflowInputOverrideDto[];

  @ValidateNested()
  @Type(() => ContentMixConfigDto)
  @IsOptional()
  @ApiProperty({
    description: 'Content mix configuration',
    required: false,
    type: ContentMixConfigDto,
  })
  contentMix?: ContentMixConfigDto;

  @IsNumber()
  @IsOptional()
  @Min(1)
  @Max(100)
  @ApiProperty({
    description:
      'Weekly posting target; separate from the configured publishing ceiling',
    required: false,
  })
  postsPerWeek?: number;

  @IsInt()
  @IsOptional()
  @Min(1)
  @Max(1000)
  @ApiProperty({
    description:
      'Maximum content groups scheduled or published per local ISO week',
    required: false,
  })
  publishingCeilingPerWeek?: number;

  @IsInt()
  @IsOptional()
  @Min(0)
  @Max(100)
  @ApiProperty({
    description: 'Desired reserve of unscheduled quality-approved drafts',
    required: false,
  })
  readyDraftReserve?: number;

  @IsInt()
  @IsOptional()
  @Min(0)
  @Max(MAX_AGENT_VIDEOS_PER_DAY)
  @ApiProperty({
    description:
      'Videos to create per local day for review; 0 turns the daily video plan off',
    required: false,
  })
  videosPerDay?: number;

  @IsIn(AGENT_VIDEO_PRESETS)
  @IsOptional()
  @ApiProperty({
    description: 'Visual style the daily videos follow',
    enum: AGENT_VIDEO_PRESETS,
    required: false,
  })
  videoPreset?: AgentVideoPreset | null;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({ description: 'Enable engagement discovery', required: false })
  engagementEnabled?: boolean;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  @ApiProperty({ description: 'Engagement search keywords', required: false })
  engagementKeywords?: string[];

  @IsString()
  @IsOptional()
  @ApiProperty({ description: 'Engagement reply tone', required: false })
  engagementTone?: string;

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Max engagements per day', required: false })
  maxEngagementsPerDay?: number;

  @IsEnum(AgentRunFrequency)
  @IsOptional()
  @ApiProperty({
    description: 'Run frequency',
    enum: AgentRunFrequency,
    required: false,
  })
  runFrequency?: AgentRunFrequency;

  @IsString()
  @IsOptional()
  @ApiProperty({ description: 'Timezone', required: false })
  timezone?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  @ApiProperty({
    description: 'Preferred posting times (HH:MM format)',
    required: false,
  })
  preferredPostingTimes?: string[];

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Daily credit budget', required: false })
  dailyCreditBudget?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({
    description:
      'Minimum organization credits required to keep strategy active',
    required: false,
  })
  minCreditThreshold?: number;

  @IsNumber()
  @IsOptional()
  @ApiProperty({ description: 'Weekly credit budget', required: false })
  weeklyCreditBudget?: number;

  @ValidateNested()
  @Type(() => BudgetPolicyDto)
  @IsOptional()
  @ApiProperty({
    description: 'Monthly pacing and retry policy',
    required: false,
    type: BudgetPolicyDto,
  })
  budgetPolicy?: BudgetPolicyDto;

  @IsNumber()
  @IsOptional()
  @Min(0)
  @Max(1)
  @ApiProperty({
    description: 'Auto-publish confidence threshold',
    required: false,
  })
  autoPublishConfidenceThreshold?: number;

  @ValidateNested()
  @Type(() => PublishPolicyDto)
  @IsOptional()
  @ApiProperty({
    description: 'Publish gating policy',
    required: false,
    type: PublishPolicyDto,
  })
  publishPolicy?: PublishPolicyDto;

  @ValidateNested()
  @Type(() => ReportingPolicyDto)
  @IsOptional()
  @ApiProperty({
    description: 'Reporting configuration',
    required: false,
    type: ReportingPolicyDto,
  })
  reportingPolicy?: ReportingPolicyDto;

  @ValidateNested()
  @Type(() => RankingPolicyDto)
  @IsOptional()
  @ApiProperty({
    description: 'Opportunity ranking weights',
    required: false,
    type: RankingPolicyDto,
  })
  rankingPolicy?: RankingPolicyDto;

  @IsDate()
  @Type(() => Date)
  @IsOptional()
  @ApiProperty({ description: 'Next scheduled run time', required: false })
  nextRunAt?: Date;

  @IsDate()
  @Type(() => Date)
  @IsOptional()
  @ApiProperty({ description: 'Daily reset timestamp', required: false })
  dailyResetAt?: Date;

  @IsDate()
  @Type(() => Date)
  @IsOptional()
  @ApiProperty({
    description: 'Daily credit reset timestamp',
    required: false,
  })
  dailyCreditResetAt?: Date;

  @IsDate()
  @Type(() => Date)
  @IsOptional()
  @ApiProperty({ description: 'Monthly reset timestamp', required: false })
  monthlyResetAt?: Date;
}
