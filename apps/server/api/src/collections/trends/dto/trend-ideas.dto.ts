import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsNumber, IsOptional, Max, Min } from 'class-validator';

export enum Platform {
  TIKTOK = 'tiktok',
  INSTAGRAM = 'instagram',
  LINKEDIN = 'linkedin',
  TWITTER = 'twitter',
  YOUTUBE = 'youtube',
  REDDIT = 'reddit',
  PINTEREST = 'pinterest',
}

export class GenerateTrendIdeasDto {
  @ApiProperty({
    description: 'Social media platform to generate trend ideas for',
    enum: Platform,
    enumName: 'TrendPlatform',
    required: false,
  })
  @IsEnum(Platform)
  @IsOptional()
  platform?: Platform;

  @ApiProperty({
    description: 'Maximum number of trend ideas to generate',
    maximum: 100,
    minimum: 1,
    required: false,
  })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  @IsOptional()
  limit?: number;

  @ApiProperty({
    description: 'Organization ID',
    required: false,
  })
  @IsEntityId()
  @IsOptional()
  organizationId?: string;

  @ApiProperty({
    description: 'Brand ID to generate trend ideas for',
    required: false,
  })
  @IsEntityId()
  @IsOptional()
  brandId?: string;
}

export interface TrendIdea {
  title: string;
  description: string;
  platform: string;
  contentType: 'video' | 'image' | 'carousel' | 'thread' | 'text';
  estimatedViews?: number;
  hashtags?: string[];
  caption?: string;
}
