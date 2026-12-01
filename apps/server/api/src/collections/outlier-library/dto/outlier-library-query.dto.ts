import { OutlierPaginationDto } from '@api/collections/outliers/dto/outlier-query.dto';
import {
  OUTLIER_BASELINE_LOOKUP_MAX_HANDLES,
  OUTLIER_LIBRARY_LISTED_PLATFORMS,
  type OutlierLibraryListedPlatform,
  type OutlierLibraryTier,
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
