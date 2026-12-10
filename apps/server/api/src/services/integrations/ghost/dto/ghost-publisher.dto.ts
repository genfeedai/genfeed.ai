import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const GHOST_POST_STATUSES = ['draft', 'published'] as const;

/**
 * Body of the Ghost connect. The site address and key are checked in full by
 * `parseGhostConnectInput`; the brand is looked up inside the caller's
 * organization before the site is contacted.
 */
export class GhostConnectDto {
  @ApiProperty({ description: 'The Ghost site address' })
  @IsString()
  @MaxLength(2048)
  readonly ghostUrl!: string;

  @ApiProperty({ description: 'The Ghost Admin API key' })
  @IsString()
  @MaxLength(500)
  readonly apiKey!: string;

  @ApiProperty({ description: 'The brand the site is connected to' })
  @IsEntityId()
  readonly brandId!: string;
}

/** Body of a post created on a Ghost site with the caller's own key. */
export class GhostCreatePostDto {
  @ApiProperty()
  @IsString()
  @MaxLength(2048)
  readonly ghostUrl!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(500)
  readonly apiKey!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(500)
  readonly title!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(1_000_000)
  readonly html!: string;

  @ApiPropertyOptional({ enum: GHOST_POST_STATUSES })
  @IsOptional()
  @IsIn(GHOST_POST_STATUSES)
  readonly status?: (typeof GHOST_POST_STATUSES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  readonly featureImage?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  readonly tags?: string[];
}
