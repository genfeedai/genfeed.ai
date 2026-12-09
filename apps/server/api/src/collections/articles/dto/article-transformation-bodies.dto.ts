import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const MODEL_KEY_MAX = 200;
const IMAGE_SIDE_MAX = 8192;
const VIDEO_SECONDS_MAX = 600;

/** Body of an article cover image request. */
export class GenerateArticleImageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(MODEL_KEY_MAX)
  readonly model?: string;

  @ApiPropertyOptional({ maximum: IMAGE_SIDE_MAX, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(IMAGE_SIDE_MAX)
  readonly width?: number;

  @ApiPropertyOptional({ maximum: IMAGE_SIDE_MAX, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(IMAGE_SIDE_MAX)
  readonly height?: number;
}

/** Body of an article video request. */
export class GenerateArticleVideoDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(MODEL_KEY_MAX)
  readonly model?: string;

  @ApiPropertyOptional({ description: 'Seconds', minimum: 1 })
  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(1)
  @Max(VIDEO_SECONDS_MAX)
  readonly duration?: number;
}
