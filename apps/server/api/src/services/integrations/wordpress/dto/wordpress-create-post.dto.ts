import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

/** A WordPress.com site id (`123456`) or site address (`blog.example.com`). */
const WORDPRESS_SITE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;

/** Body of a post created on a WordPress.com site with the caller's token. */
export class WordPressCreatePostDto {
  @ApiProperty()
  @IsString()
  @MaxLength(4096)
  readonly accessToken!: string;

  @ApiProperty({ description: 'The WordPress.com site id or address' })
  @IsString()
  @MaxLength(253)
  @Matches(WORDPRESS_SITE_PATTERN)
  readonly siteId!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(500)
  readonly title!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(1_000_000)
  readonly content!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  readonly status?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  readonly categories?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  readonly tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  readonly featuredImage?: string;
}
