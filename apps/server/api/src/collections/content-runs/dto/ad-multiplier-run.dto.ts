import type { AdMultiplierSelection } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import {
  CONTENT_LANGUAGES,
  type ContentLanguage,
} from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { ApiProperty } from '@nestjs/swagger';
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
} from 'class-validator';

const INPUT_HASH_PATTERN = /^[a-f0-9]{64}$/;

export class QuoteAdMultiplierDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  sourceVideoId!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  avatarImageIds!: string[];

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

export class ListAdMultiplierRunsDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  sourceVideoId!: string;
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
