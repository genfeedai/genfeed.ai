import {
  CONTENT_LANGUAGES,
  type ContentLanguage,
} from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class TranslateVideoDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(CONTENT_LANGUAGES, { each: true })
  @ApiProperty({
    description:
      'Languages to dub the video into, as ISO 639-1 codes. Each one becomes its own video.',
    enum: CONTENT_LANGUAGES,
    isArray: true,
    required: true,
  })
  readonly languages!: ContentLanguage[];

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @ApiPropertyOptional({
    description:
      'Send the same key when retrying a request whose answer was lost. The first result is returned and no second job starts.',
    maxLength: 100,
  })
  readonly idempotencyKey?: string;
}
