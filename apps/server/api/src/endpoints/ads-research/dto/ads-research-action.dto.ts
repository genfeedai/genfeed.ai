import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  AdsChannel,
  type AdsResearchPlatform,
  adsResearchPlatformValues,
} from '@genfeedai/contracts/interfaces';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** An ad the caller picked in research, and the brand it is adapted for. */
export class AdsResearchActionDto {
  /** The ad's id in the research source or the ad network. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  adId!: string;

  @IsIn(['public', 'my_accounts'])
  source!: 'public' | 'my_accounts';

  @IsOptional()
  @IsEntityId()
  brandId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  brandName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  industry?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  objective?: string;

  @IsOptional()
  @IsIn(adsResearchPlatformValues)
  platform?: AdsResearchPlatform;

  @IsOptional()
  @IsEnum(AdsChannel)
  channel?: AdsChannel;

  /** The connected ad account's credential, a row of the organization. */
  @IsOptional()
  @IsEntityId()
  credentialId?: string;

  /** The ad account's id in the ad network. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  adAccountId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  loginCustomerId?: string;
}

export class AdsResearchLaunchPrepDto extends AdsResearchActionDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1_000_000)
  dailyBudget?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  campaignName?: string;

  @IsOptional()
  @IsBoolean()
  createWorkflow?: boolean;
}

/** A public ad whose media is copied into the brand's Library. */
export class AdsResearchImportDto {
  /** The ad's id in public research. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  adId!: string;

  @IsOptional()
  @IsEntityId()
  brandId?: string;
}
