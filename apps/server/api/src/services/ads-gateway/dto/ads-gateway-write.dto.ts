import { FORBID_NON_WHITELISTED } from '@api/helpers/pipes/validation.pipe';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const BUDGET_MAX = 1_000_000_000;

/**
 * The account a write goes to. The credential is looked up inside the caller's
 * organization by `AdsGatewayRequestContextService`; the account and manager
 * ids belong to the ad platform.
 */
export class AdsGatewayContextBodyDto {
  @ApiProperty({ description: 'The ad account on the platform' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly adAccountId!: string;

  @ApiProperty({ description: 'The connected credential to write with' })
  @IsEntityId()
  readonly credentialId!: string;

  @ApiPropertyOptional({ description: 'Google Ads manager account' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly loginCustomerId?: string;
}

/**
 * `status` is checked by the controller: only the exact string `PAUSED` or no
 * status is accepted, so a campaign can never be created or updated active.
 */
export class AdsGatewayCreateCampaignDto extends AdsGatewayContextBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  readonly name!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  readonly objective!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(BUDGET_MAX)
  readonly dailyBudget?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(BUDGET_MAX)
  readonly lifetimeBudget?: number;

  @ApiPropertyOptional({ description: 'Omitted or the exact string PAUSED' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  readonly status?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  readonly specialAdCategories?: string[];
}

export class AdsGatewayUpdateAdDto extends AdsGatewayContextBodyDto {
  static readonly [FORBID_NON_WHITELISTED] = true;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  readonly name?: string;

  @ApiPropertyOptional({ description: 'Omitted or the exact string PAUSED' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  readonly status?: string;
}

export class AdsGatewayUpdateCampaignDto extends AdsGatewayUpdateAdDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(BUDGET_MAX)
  readonly dailyBudget?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(BUDGET_MAX)
  readonly lifetimeBudget?: number;
}

export class AdsGatewayUpdateAdSetDto extends AdsGatewayUpdateCampaignDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  @MaxLength(64)
  readonly endTime?: string;
}

export class AdsGatewayCreateAdSetDto extends AdsGatewayContextBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  readonly name!: string;

  @ApiProperty({ description: 'The campaign on the ad platform' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly campaignId!: string;

  @ApiProperty({
    description:
      'Targeting as the platform adapter reads it; its shape differs per platform',
    type: Object,
  })
  @IsObject()
  readonly targeting!: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(BUDGET_MAX)
  readonly dailyBudget?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(BUDGET_MAX)
  readonly lifetimeBudget?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  readonly billingEvent?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  readonly optimizationGoal?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  readonly startTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  readonly endTime?: string;
}

export class AdsGatewayAdCreativeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  readonly title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  readonly body?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly imageHash?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly videoId?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  readonly linkUrl!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  readonly callToAction?: string;
}

export class AdsGatewayCreateAdDto extends AdsGatewayContextBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  readonly name!: string;

  @ApiProperty({ description: 'The ad set on the ad platform' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly adSetId!: string;

  @ApiProperty({ type: AdsGatewayAdCreativeDto })
  @IsObject()
  @ValidateNested()
  @Type(() => AdsGatewayAdCreativeDto)
  readonly creative!: AdsGatewayAdCreativeDto;
}
