import { FORBID_NON_WHITELISTED } from '@api/helpers/pipes/validation.pipe';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  META_DRAFT_GOALS,
  META_DRAFT_MAX_TEXTS,
  type MetaDraftGoal,
} from '@genfeedai/contracts/constants/meta-draft-ads.constant';
import {
  META_AD_AGE,
  META_AD_MAX_COUNTRIES,
  META_SPECIAL_AD_CATEGORIES,
  type MetaSpecialAdCategory,
} from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import type {
  MetaDraftDelivery,
  MetaLibraryDraftInput,
} from '@genfeedai/contracts/interfaces';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsISO31661Alpha2,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const ACCOUNT = /^act_[0-9]+$/;
const PIXEL = /^[0-9]+$/;
const TEXT = /\S/;

/** All of it or none of it: a person reviews budget and audience together. */
export class MetaDraftDeliveryDto implements MetaDraftDelivery {
  @IsNumber({ allowInfinity: false, allowNaN: false, maxDecimalPlaces: 2 })
  @IsPositive()
  readonly dailyBudget!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(META_AD_MAX_COUNTRIES)
  @ArrayUnique()
  @IsISO31661Alpha2({ each: true })
  readonly countries!: string[];

  @IsInt()
  @Min(META_AD_AGE.MIN)
  @Max(META_AD_AGE.MAX)
  readonly ageMin!: number;

  @IsInt()
  @Min(META_AD_AGE.MIN)
  @Max(META_AD_AGE.MAX)
  readonly ageMax!: number;
}

export class MetaLibraryDraftDto implements MetaLibraryDraftInput {
  static readonly [FORBID_NON_WHITELISTED] = true;

  @IsUUID()
  readonly requestId!: string;

  @IsEntityId()
  readonly credentialId!: string;

  @Matches(ACCOUNT)
  @MaxLength(64)
  readonly adAccountId!: string;

  /** Stated by a person. `['NONE']` says no category applies; leaving it out is refused. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(META_SPECIAL_AD_CATEGORIES, { each: true })
  readonly specialAdCategories!: MetaSpecialAdCategory[];

  /** Stated by the caller. It is never assumed: it decides who Meta looks for. */
  @IsIn(META_DRAFT_GOALS)
  readonly goal!: MetaDraftGoal;

  @ValidateIf(
    ({ goal, pixelId }: MetaLibraryDraftDto) =>
      goal === 'SALES' || pixelId !== undefined,
  )
  @Matches(PIXEL)
  @MaxLength(64)
  readonly pixelId?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsEntityId({ each: true })
  readonly assetIds!: string[];

  @IsString()
  @Matches(TEXT)
  @MaxLength(200)
  readonly name!: string;

  @IsString()
  @Matches(TEXT)
  @MaxLength(255)
  readonly headline!: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(META_DRAFT_MAX_TEXTS - 1)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(TEXT, { each: true })
  @MaxLength(255, { each: true })
  readonly extraHeadlines?: string[];

  @IsString()
  @Matches(TEXT)
  @MaxLength(5000)
  readonly body!: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(META_DRAFT_MAX_TEXTS - 1)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(TEXT, { each: true })
  @MaxLength(5000, { each: true })
  readonly extraBodies?: string[];

  @IsUrl({ protocols: ['https'], require_protocol: true, disallow_auth: true })
  @MaxLength(2048)
  readonly linkUrl!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => MetaDraftDeliveryDto)
  readonly delivery?: MetaDraftDeliveryDto;
}
