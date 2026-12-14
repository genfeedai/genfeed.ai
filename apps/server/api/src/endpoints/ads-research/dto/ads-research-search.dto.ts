import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Live keyword search against a public transparency ad archive (Meta, TikTok). */
export class AdsResearchSearchDto {
  @IsOptional()
  @IsEntityId()
  brandId?: string;

  /** Public ad archive platform to search; defaults to `meta`. */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  platform?: string;

  /** Keyword phrase to search in the archive (2 to 100 characters). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  keyword!: string;

  /** Optional ISO-3166-1 alpha-2 country codes (up to 3). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  countries?: string[];

  /** Creative format filter; defaults to `visual`. */
  @IsOptional()
  @IsIn(['visual', 'image', 'video'])
  mediaType?: 'visual' | 'image' | 'video';

  /** Maximum number of ads to return (1 to 20, default 10). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number;
}
