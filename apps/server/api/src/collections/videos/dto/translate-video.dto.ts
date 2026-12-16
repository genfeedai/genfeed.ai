import {
  CONTENT_LANGUAGES,
  type ContentLanguage,
} from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { ApiProperty } from '@nestjs/swagger';
import { ArrayNotEmpty, ArrayUnique, IsArray, IsIn } from 'class-validator';

export class TranslateVideoDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(CONTENT_LANGUAGES, { each: true })
  @ApiProperty({
    description:
      'Languages to dub the video into, as ISO 639-1 codes. Each one becomes its own video and is priced on its own.',
    enum: CONTENT_LANGUAGES,
    isArray: true,
    required: true,
  })
  readonly languages!: ContentLanguage[];
}
