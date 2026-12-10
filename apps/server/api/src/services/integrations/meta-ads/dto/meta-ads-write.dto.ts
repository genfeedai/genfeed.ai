import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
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
 * The ad account the write goes to. The account belongs to Meta: the
 * controller reaches it with the caller's own connected Facebook credential,
 * so an account the caller cannot use is refused by Meta.
 */
export class MetaAdsAccountBodyDto {
  @ApiProperty({ description: 'The Meta ad account id' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly adAccountId!: string;
}

/**
 * `status` is checked by the controller: only the exact string `PAUSED` or no
 * status is accepted, so a campaign can never be created or updated active.
 */
export class MetaAdsCreateCampaignDto extends MetaAdsAccountBodyDto {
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

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  readonly specialAdCategories?: string[];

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
}

export class MetaAdsUpdateCampaignDto {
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

export class MetaAdsRegionDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  readonly key!: string;
}

export class MetaAdsCityDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  readonly key!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  readonly radius?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  readonly distanceUnit?: string;
}

export class MetaAdsGeoLocationsDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(250)
  @IsString({ each: true })
  @MaxLength(10, { each: true })
  readonly countries?: string[];

  @ApiPropertyOptional({ type: [MetaAdsRegionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(250)
  @ValidateNested({ each: true })
  @Type(() => MetaAdsRegionDto)
  readonly regions?: MetaAdsRegionDto[];

  @ApiPropertyOptional({ type: [MetaAdsCityDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(250)
  @ValidateNested({ each: true })
  @Type(() => MetaAdsCityDto)
  readonly cities?: MetaAdsCityDto[];
}

export class MetaAdsInterestDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  readonly id!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(255)
  readonly name!: string;
}

export class MetaAdsCustomAudienceDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  readonly id!: string;
}

/** Targeting as `MetaAdsService` reads it; any other key is dropped. */
export class MetaAdsTargetingDto {
  @ApiPropertyOptional({ type: MetaAdsGeoLocationsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MetaAdsGeoLocationsDto)
  readonly geoLocations?: MetaAdsGeoLocationsDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(13)
  @Max(65)
  readonly ageMin?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(13)
  @Max(65)
  readonly ageMax?: number;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsInt({ each: true })
  readonly genders?: number[];

  @ApiPropertyOptional({ type: [MetaAdsInterestDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => MetaAdsInterestDto)
  readonly interests?: MetaAdsInterestDto[];

  @ApiPropertyOptional({ type: [MetaAdsCustomAudienceDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => MetaAdsCustomAudienceDto)
  readonly customAudiences?: MetaAdsCustomAudienceDto[];
}

export class MetaAdsCreateAdSetDto extends MetaAdsAccountBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  readonly name!: string;

  @ApiProperty({ description: 'The Meta campaign id' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly campaignId!: string;

  @ApiProperty({ type: MetaAdsTargetingDto })
  @IsObject()
  @ValidateNested()
  @Type(() => MetaAdsTargetingDto)
  readonly targeting!: MetaAdsTargetingDto;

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

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  readonly billingEvent!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  readonly optimizationGoal!: string;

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

export class MetaAdsUpdateAdSetDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  readonly name?: string;

  @ApiPropertyOptional({ type: MetaAdsTargetingDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MetaAdsTargetingDto)
  readonly targeting?: MetaAdsTargetingDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(BUDGET_MAX)
  readonly dailyBudget?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  readonly status?: string;
}

export class MetaAdsCreativeDto {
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
  @MaxLength(200)
  readonly pageId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  readonly callToAction?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  readonly thumbnailUrl?: string;
}

export class MetaAdsCreateAdDto extends MetaAdsAccountBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  readonly name!: string;

  @ApiProperty({ description: 'The Meta ad set id' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly adSetId!: string;

  @ApiProperty({ type: MetaAdsCreativeDto })
  @IsObject()
  @ValidateNested()
  @Type(() => MetaAdsCreativeDto)
  readonly creative!: MetaAdsCreativeDto;
}

/** Body of an image upload; the address is fetched through the SSRF guard. */
export class MetaAdsUploadImageDto extends MetaAdsAccountBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  readonly imageUrl!: string;
}

export class MetaAdsUploadVideoDto extends MetaAdsAccountBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  readonly videoUrl!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  readonly title?: string;
}
