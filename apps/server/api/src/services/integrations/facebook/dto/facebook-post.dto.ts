import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const MEDIA_TYPES = ['image', 'video'] as const;

/**
 * A post on a Facebook page with the page token the caller sends. The page id
 * belongs to Facebook and the token decides which pages can be reached.
 */
export class FacebookCreatePostDto {
  @ApiProperty({ description: 'The Facebook page id' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly pageId!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  readonly pageAccessToken!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100_000)
  readonly message!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  readonly mediaUrl?: string;

  @ApiPropertyOptional({ enum: MEDIA_TYPES })
  @IsOptional()
  @IsIn(MEDIA_TYPES)
  readonly mediaType?: (typeof MEDIA_TYPES)[number];
}

export class FacebookSchedulePostDto extends FacebookCreatePostDto {
  @ApiProperty({ description: 'When to publish, as an ISO 8601 date' })
  @IsDateString()
  readonly scheduledTime!: string;
}
