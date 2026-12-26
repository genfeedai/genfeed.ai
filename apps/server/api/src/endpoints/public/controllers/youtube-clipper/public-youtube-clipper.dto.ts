import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';

const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]+$/;

export class CreatePublicYoutubeClipperPreviewDto {
  @ApiPropertyOptional({
    description:
      'Recommendation to render. Defaults to the highest-ranked recommendation.',
  })
  @IsOptional()
  @IsString()
  @Length(1, 128)
  @Matches(SAFE_IDENTIFIER_PATTERN)
  readonly recommendationId?: string;
}
