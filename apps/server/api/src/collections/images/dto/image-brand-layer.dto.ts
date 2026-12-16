import type { GenerationBrandLayerRequest } from '@genfeedai/contracts/interfaces';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const SINGLE_LINE_TEXT = /^\P{Cc}*$/u;

/** The logo and headline code lays over the finished still, on a copy. */
export class ImageBrandLayerDto implements GenerationBrandLayerRequest {
  @IsOptional()
  @IsBoolean()
  @ApiProperty({
    description: "Place the brand's own logo file on a copy of the picture",
    required: false,
  })
  readonly logo?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Matches(SINGLE_LINE_TEXT, {
    message: 'headline must be a single line without control characters',
  })
  @ApiProperty({
    description:
      "Exact text to set in the brand's heading font on a copy of the picture",
    maxLength: 120,
    required: false,
  })
  readonly headline?: string;
}
