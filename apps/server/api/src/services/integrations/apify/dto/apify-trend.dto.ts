import { Platform, Timeframe } from '@genfeedai/contracts';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

/**
 * DTO for fetching trends with options
 */
export class GetViralVideosDto {
  @ApiPropertyOptional({ enum: ['market', 'brand'] })
  @IsOptional()
  @IsEnum(['market', 'brand'])
  relevance?: 'market' | 'brand';

  @ApiPropertyOptional({
    description: 'Active brand for relevant video discovery',
  })
  @IsOptional()
  @IsString()
  brandId?: string;

  @ApiPropertyOptional({
    description: 'Platform to filter videos by',
    enum: Platform,
    enumName: 'Platform',
  })
  @IsOptional()
  @IsString()
  platform?: Platform;

  @ApiPropertyOptional({
    default: 50,
    description: 'Maximum number of videos to return',
    maximum: 100,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    default: Timeframe.H24,
    description: 'Timeframe for leaderboard',
    enum: [Timeframe.H24, Timeframe.H72, Timeframe.D7],
  })
  @IsOptional()
  @IsEnum([Timeframe.H24, Timeframe.H72, Timeframe.D7])
  timeframe?: Timeframe.H24 | Timeframe.H72 | Timeframe.D7;
}

/**
 * DTO for fetching trending hashtags
 */
export class GetTrendingHashtagsDto extends GetViralVideosDto {}

/** DTO for the same scoped observed-sound read. */
export class GetTrendingSoundsDto extends GetViralVideosDto {}

/**
 * Response DTO for trend data
 */
