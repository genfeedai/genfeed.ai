import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  AnalyticsMetric,
  CredentialPlatform,
  OrganizationCategory,
  OrganizationLifecycleStatus,
  OrganizationSourceFilter,
} from '@genfeedai/contracts';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export enum LeaderboardSort {
  ENGAGEMENT = 'engagement',
  VIEWS = 'views',
  POSTS = 'posts',
  /** Generated assets created in the selected date range. */
  GENERATIONS = 'generations',
}

/** Which owners an organization list keeps, by how they signed up. */
export enum OrganizationEmailClassFilter {
  COMPANY = 'company',
  PERSONAL = 'personal',
}

/** Whether an organization has ever generated an asset or published a post. */
export enum OrganizationUsageFilter {
  ACTIVE = 'active',
  INACTIVE = 'inactive',
}

export enum LeaderboardOrder {
  ASC = 'asc',
  DESC = 'desc',
}

export class AnalyticsDateRangeDto {
  @IsOptional()
  @IsEntityId()
  credentialId?: string;

  @IsOptional()
  @IsEntityId()
  postId?: string;

  @IsOptional()
  @IsEnum(CredentialPlatform)
  declare platform?: string;

  @ApiProperty({
    description:
      'Start date for analytics (YYYY-MM-DD). Defaults to 30 days before endDate.',
    example: '2024-01-01',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiProperty({
    description: 'End date for analytics (YYYY-MM-DD). Defaults to yesterday.',
    example: '2024-01-31',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiProperty({
    description: 'Brand ID to filter analytics by',
    required: false,
  })
  @IsOptional()
  @IsEntityId()
  brandId?: string;

  @ApiProperty({
    description:
      'Organization ID. Narrows a superadmin read to one tenant; customers may only name their own.',
    required: false,
  })
  @IsOptional()
  @IsEntityId()
  organizationId?: string;
}

export class LeaderboardQueryDto extends AnalyticsDateRangeDto {
  @ApiProperty({
    default: 'engagement',
    description: 'Sort field for leaderboard',
    enum: LeaderboardSort,
    enumName: 'LeaderboardSort',
    required: false,
  })
  @IsOptional()
  @IsEnum(LeaderboardSort)
  sort?: LeaderboardSort = LeaderboardSort.ENGAGEMENT;

  @ApiProperty({
    default: 10,
    description: 'Number of results to return',
    maximum: 100,
    minimum: 1,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number = 10;
}

export class AdminOrgsQueryDto extends AnalyticsDateRangeDto {
  @ApiProperty({
    default: 1,
    description: 'Page number for pagination',
    minimum: 1,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number = 1;

  @ApiProperty({
    default: 20,
    description: 'Number of results per page',
    maximum: 100,
    minimum: 1,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiProperty({
    default: 'engagement',
    description: 'Sort field',
    enum: LeaderboardSort,
    enumName: 'LeaderboardSort',
    required: false,
  })
  @IsOptional()
  @IsEnum(LeaderboardSort)
  sort?: LeaderboardSort = LeaderboardSort.ENGAGEMENT;

  @ApiProperty({
    default: 'desc',
    description: 'Sort direction for the sort field',
    enum: LeaderboardOrder,
    enumName: 'LeaderboardOrder',
    required: false,
  })
  @IsOptional()
  @IsEnum(LeaderboardOrder)
  order?: LeaderboardOrder = LeaderboardOrder.DESC;

  @ApiProperty({
    description: 'Only organizations that declared this type at onboarding',
    enum: OrganizationCategory,
    enumName: 'OrganizationCategory',
    required: false,
  })
  @IsOptional()
  @IsEnum(OrganizationCategory)
  type?: OrganizationCategory;

  @ApiProperty({
    description:
      'Only organizations whose owner signed up with a work address (company) or a free provider (personal)',
    enum: OrganizationEmailClassFilter,
    enumName: 'OrganizationEmailClassFilter',
    required: false,
  })
  @IsOptional()
  @IsEnum(OrganizationEmailClassFilter)
  emailClass?: OrganizationEmailClassFilter;

  @ApiProperty({
    description:
      'Only organizations that have (active) or have never (inactive) generated an asset or published a post',
    enum: OrganizationUsageFilter,
    enumName: 'OrganizationUsageFilter',
    required: false,
  })
  @IsOptional()
  @IsEnum(OrganizationUsageFilter)
  usage?: OrganizationUsageFilter;

  @ApiProperty({
    description:
      'Only organizations in this lifecycle status (onboarding, free, trial, subscribed, past_due, cancelled)',
    enum: OrganizationLifecycleStatus,
    enumName: 'OrganizationLifecycleStatus',
    required: false,
  })
  @IsOptional()
  @IsEnum(OrganizationLifecycleStatus)
  status?: OrganizationLifecycleStatus;

  @ApiProperty({
    description:
      'Only organizations an operator prepared (concierge) or that signed up on their own (self_serve)',
    enum: OrganizationSourceFilter,
    enumName: 'OrganizationSourceFilter',
    required: false,
  })
  @IsOptional()
  @IsEnum(OrganizationSourceFilter)
  source?: OrganizationSourceFilter;

  @ApiProperty({
    description:
      'Case-insensitive organization name search, applied before paging',
    maxLength: 200,
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;
}

export class AdminBrandsQueryDto extends AnalyticsDateRangeDto {
  @ApiProperty({
    default: 1,
    description: 'Page number for pagination',
    minimum: 1,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number = 1;

  @ApiProperty({
    default: 20,
    description: 'Number of results per page',
    maximum: 100,
    minimum: 1,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiProperty({
    default: 'engagement',
    description: 'Sort field',
    enum: LeaderboardSort,
    enumName: 'LeaderboardSort',
    required: false,
  })
  @IsOptional()
  @IsEnum(LeaderboardSort)
  sort?: LeaderboardSort = LeaderboardSort.ENGAGEMENT;

  @ApiProperty({
    description: 'Case-insensitive brand name search, applied before paging',
    maxLength: 200,
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;
}

export class AnalyticsFilterQueryDto extends AnalyticsDateRangeDto {
  @ApiProperty({
    description: 'Brand ID to filter by',
    required: false,
  })
  @IsOptional()
  @IsEntityId()
  declare brandId?: string;

  @ApiProperty({
    description: 'Platform to filter by',
    required: false,
  })
  @IsOptional()
  @IsEnum(CredentialPlatform)
  declare platform?: string;
}

export class AnalyticsExportQueryDto extends AnalyticsFilterQueryDto {
  @ApiProperty({
    description: 'Selected post ID to export',
    required: false,
  })
  @IsOptional()
  @IsString()
  declare postId?: string;

  @ApiProperty({
    description: 'Export format',
    enum: ['csv', 'xlsx'],
    required: false,
  })
  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: 'csv' | 'xlsx';

  @ApiProperty({
    description: 'Comma-separated export fields',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  fields?: string;
}

export class TopContentQueryDto extends AnalyticsDateRangeDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  page?: number;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  search?: string;

  @IsOptional()
  @IsIn(['extension'])
  source?: 'extension';

  @ApiProperty({
    default: 10,
    description: 'Number of results to return',
    maximum: 100,
    minimum: 1,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number = 10;

  @ApiProperty({
    default: AnalyticsMetric.VIEWS,
    description: 'Metric to sort by',
    enum: [
      AnalyticsMetric.VIEWS,
      AnalyticsMetric.ENGAGEMENT,
      AnalyticsMetric.LIKES,
    ],
    required: false,
  })
  @IsOptional()
  @IsEnum(AnalyticsMetric)
  metric?:
    | AnalyticsMetric.VIEWS
    | AnalyticsMetric.ENGAGEMENT
    | AnalyticsMetric.LIKES = AnalyticsMetric.VIEWS;

  @ApiProperty({
    description: 'Brand ID to filter by',
    required: false,
  })
  @IsOptional()
  @IsEntityId()
  declare brandId?: string;

  @ApiProperty({
    description: 'Platform to filter by',
    required: false,
  })
  @IsOptional()
  @IsEnum(CredentialPlatform)
  declare platform?: string;
}

export class GrowthQueryDto extends AnalyticsDateRangeDto {
  @ApiProperty({
    default: AnalyticsMetric.VIEWS,
    description: 'Metric to track growth for',
    enum: [
      AnalyticsMetric.VIEWS,
      AnalyticsMetric.ENGAGEMENT,
      AnalyticsMetric.POSTS,
    ],
    required: false,
  })
  @IsOptional()
  @IsEnum(AnalyticsMetric)
  metric?:
    | AnalyticsMetric.VIEWS
    | AnalyticsMetric.ENGAGEMENT
    | AnalyticsMetric.POSTS = AnalyticsMetric.VIEWS;

  // brandId is inherited from AnalyticsDateRangeDto
}

export class ViralHooksQueryDto extends AnalyticsDateRangeDto {
  @ApiProperty({
    description: 'Brand ID to filter by',
    required: false,
  })
  @IsOptional()
  @IsEntityId()
  declare brandId?: string;

  @ApiProperty({
    description: 'Restrict analysis to posts at or above this outlier tier',
    enum: ['outlier', 'breakout'],
    required: false,
  })
  @IsOptional()
  @IsIn(['outlier', 'breakout'])
  minOutlierTier?: 'outlier' | 'breakout';

  @ApiProperty({
    description: 'Restrict analysis to a single published post',
    required: false,
  })
  @IsOptional()
  @IsEntityId()
  postId?: string;
}
