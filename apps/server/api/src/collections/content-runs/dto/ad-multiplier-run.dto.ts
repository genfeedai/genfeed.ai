import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import type { AdMultiplierSelection } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import {
  CONTENT_LANGUAGES,
  type ContentLanguage,
} from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const INPUT_HASH_PATTERN = /^[a-f0-9]{64}$/;

export class AdMultiplierAvatarDto {
  @ApiProperty()
  @IsEntityId()
  imageId!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsEntityId()
  voiceId?: string;
}

export class QuoteAdMultiplierDto {
  @ApiProperty()
  @IsEntityId()
  sourceVideoId!: string;

  @ApiProperty({ type: [AdMultiplierAvatarDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AdMultiplierAvatarDto)
  avatars!: AdMultiplierAvatarDto[];

  @ApiProperty()
  @IsBoolean()
  hasOriginalPerson!: boolean;

  @ApiProperty({ enum: CONTENT_LANGUAGES, isArray: true })
  @IsArray()
  @IsIn(CONTENT_LANGUAGES, { each: true })
  languages!: ContentLanguage[];

  @ApiProperty({ isArray: true, required: false, type: Object })
  @IsOptional()
  @IsArray()
  changes?: AdMultiplierSelection['changes'];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  modelKey?: string;
}

export class StartAdMultiplierDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId!: string;

  @ApiProperty()
  @Matches(INPUT_HASH_PATTERN)
  inputHash!: string;

  @ApiProperty({ type: Object })
  @IsObject()
  selection!: AdMultiplierSelection;
}

export class RetryAdMultiplierVersionDto {
  @ApiProperty({ minimum: 0 })
  @IsNumber()
  @Min(0)
  credits!: number;
}

export class KeepAdMultiplierVersionDto {
  @ApiProperty()
  @IsBoolean()
  isKept!: boolean;
}
