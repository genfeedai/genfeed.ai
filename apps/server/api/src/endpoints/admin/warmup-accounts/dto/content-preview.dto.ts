import {
  MAX_CONTENT_PREVIEW_DAYS,
  MAX_CONTENT_PREVIEW_ITEMS,
} from '@genfeedai/contracts/constants';
import type {
  IContentPreviewExtendRequest,
  IContentPreviewMintRequest,
} from '@genfeedai/contracts/interfaces';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class MintContentPreviewDto implements IContentPreviewMintRequest {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_CONTENT_PREVIEW_ITEMS)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(128, { each: true })
  postIds!: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_CONTENT_PREVIEW_DAYS)
  expiresInDays?: number;
}

export class ExtendContentPreviewDto implements IContentPreviewExtendRequest {
  @IsInt()
  @Min(1)
  @Max(MAX_CONTENT_PREVIEW_DAYS)
  extendByDays!: number;
}
