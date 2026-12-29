import { OutlierPaginationDto } from '@api/collections/outliers/dto/outlier-query.dto';
import {
  OUTLIER_ACCOUNT_SIZES,
  OUTLIER_BASELINE_LOOKUP_MAX_HANDLES,
  OUTLIER_LIBRARY_LISTED_PLATFORMS,
  OUTLIER_NICHES,
  OUTLIER_POST_TYPES,
  OUTLIER_POSTED_BY,
  OUTLIER_VIDEO_FORMATS,
  type OutlierAccountSize,
  type OutlierLibraryListedPlatform,
  type OutlierLibraryTier,
  type OutlierNiche,
  type OutlierPostedBy,
  type OutlierPostType,
  type OutlierVideoFormat,
} from '@genfeedai/contracts/interfaces';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const LEADING_AT = /^@/;

/** `niche=pets,food` or a repeated key: both reach the service as a list. */
function toList({ value }: { value: unknown }): unknown {
  const values = Array.isArray(value) ? value : [value];
  return values.flatMap((entry) =>
    typeof entry === 'string'
      ? entry
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
      : [entry],
  );
}

export class OutlierLibraryQueryDto extends OutlierPaginationDto {
  @ApiProperty({ enum: OUTLIER_LIBRARY_LISTED_PLATFORMS, required: false })
  @IsOptional()
  @IsIn(OUTLIER_LIBRARY_LISTED_PLATFORMS)
  platform?: OutlierLibraryListedPlatform;

  @ApiProperty({ maxLength: 100, required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiProperty({ enum: ['outlier', 'breakout'], required: false })
  @IsOptional()
  @IsIn(['outlier', 'breakout'])
  tier?: OutlierLibraryTier;

  @ApiProperty({
    description: 'Comma separated niches; a post matches any of them.',
    enum: OUTLIER_NICHES,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @Transform(toList)
  @IsArray()
  @ArrayMaxSize(OUTLIER_NICHES.length)
  @IsIn(OUTLIER_NICHES, { each: true })
  niche?: OutlierNiche[];

  @ApiProperty({
    description: 'Comma separated post types; a post matches any of them.',
    enum: OUTLIER_POST_TYPES,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @Transform(toList)
  @IsArray()
  @ArrayMaxSize(OUTLIER_POST_TYPES.length)
  @IsIn(OUTLIER_POST_TYPES, { each: true })
  type?: OutlierPostType[];

  @ApiProperty({
    description:
      'Comma separated video formats; a post matches when its video was watched and has any of them.',
    enum: OUTLIER_VIDEO_FORMATS,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @Transform(toList)
  @IsArray()
  @ArrayMaxSize(OUTLIER_VIDEO_FORMATS.length)
  @IsIn(OUTLIER_VIDEO_FORMATS, { each: true })
  videoFormat?: OutlierVideoFormat[];

  @ApiProperty({
    description:
      'Comma separated account size bands by followers; a post matches any of them.',
    enum: OUTLIER_ACCOUNT_SIZES,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @Transform(toList)
  @IsArray()
  @ArrayMaxSize(OUTLIER_ACCOUNT_SIZES.length)
  @IsIn(OUTLIER_ACCOUNT_SIZES, { each: true })
  accountSize?: OutlierAccountSize[];

  @ApiProperty({
    description:
      'Only accounts known to be a creator, or only accounts known to be a brand.',
    enum: OUTLIER_POSTED_BY,
    required: false,
  })
  @IsOptional()
  @IsIn(OUTLIER_POSTED_BY)
  postedBy?: OutlierPostedBy;
}

/** Creator handles to look up, as `handles=a,b,c`. */
export class OutlierBaselineLookupDto {
  @ApiProperty({ enum: OUTLIER_LIBRARY_LISTED_PLATFORMS })
  @IsIn(OUTLIER_LIBRARY_LISTED_PLATFORMS)
  platform!: OutlierLibraryListedPlatform;

  @ApiProperty({
    description: 'Comma separated creator handles, at most 50.',
    type: String,
  })
  @Transform(({ value }) =>
    typeof value === 'string'
      ? [
          ...new Set(
            value
              .split(',')
              .map((handle) => handle.trim().replace(LEADING_AT, ''))
              .filter(Boolean),
          ),
        ]
      : value,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(OUTLIER_BASELINE_LOOKUP_MAX_HANDLES)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  handles!: string[];
}
