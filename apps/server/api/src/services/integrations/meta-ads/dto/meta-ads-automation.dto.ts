import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const REVIEW_STATUSES = ['approved', 'rejected'] as const;
const CREATIVE_SOURCES = [
  'content-library',
  'ai-generated',
  'manual-upload',
] as const;
const BULK_UPLOAD_STATUSES = [
  'pending',
  'processing',
  'completed',
  'failed',
  'cancelled',
  'partial',
] as const;
const MEDIA_MAX = 50;
const COPY_MAX = 25;
const COUNT_MAX = 1_000_000_000;

/** Body of the review of an optimization recommendation. */
export class MetaAdsReviewRecommendationDto {
  @ApiProperty({ enum: REVIEW_STATUSES })
  @IsIn(REVIEW_STATUSES)
  readonly status!: (typeof REVIEW_STATUSES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  readonly reason?: string;
}

/**
 * The settings of the optimization of an organization. Only these keys are
 * stored: the config object of the stored row cannot be set from a request.
 */
export class MetaAdsOptimizationConfigDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  readonly analysisWindow?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  readonly isEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  readonly maxBudgetIncreasePct?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(COUNT_MAX)
  readonly maxCpm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(COUNT_MAX)
  readonly maxDailyBudgetPerCampaign?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(COUNT_MAX)
  readonly maxTotalDailySpend?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(COUNT_MAX)
  readonly minCtr?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(COUNT_MAX)
  readonly minImpressions?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(COUNT_MAX)
  readonly minRoas?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(COUNT_MAX)
  readonly minSpend?: number;
}

/**
 * Body of a bulk upload of ad permutations. The credential is looked up
 * inside the caller's organization when the job runs; the ids of the account,
 * campaign and ad set belong to Meta. Every list is bounded because the job
 * makes one ad for each media, headline and body combination.
 */
export class MetaAdsBulkUploadDto {
  @ApiProperty({ description: 'The connected Facebook credential' })
  @IsEntityId()
  readonly credentialId!: string;

  @ApiProperty({ description: 'The Meta ad account id' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly adAccountId!: string;

  @ApiProperty({ description: 'The Meta campaign id' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly campaignId!: string;

  @ApiProperty({ description: 'The Meta ad set id' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly adSetId!: string;

  @ApiProperty({ enum: CREATIVE_SOURCES })
  @IsIn(CREATIVE_SOURCES)
  readonly creativeSource!: (typeof CREATIVE_SOURCES)[number];

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(MEDIA_MAX)
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  readonly images!: string[];

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(MEDIA_MAX)
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  readonly videos!: string[];

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COPY_MAX)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  readonly headlines!: string[];

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COPY_MAX)
  @IsString({ each: true })
  @MaxLength(5000, { each: true })
  readonly bodyCopies!: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  readonly callToAction?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  readonly linkUrl!: string;
}

export class MetaAdsBulkJobUpdateDto {
  @ApiPropertyOptional({ enum: BULK_UPLOAD_STATUSES })
  @IsOptional()
  @IsIn(BULK_UPLOAD_STATUSES)
  readonly status?: (typeof BULK_UPLOAD_STATUSES)[number];
}
