import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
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
  Max,
  Min,
} from 'class-validator';

export class MintContentPreviewDto implements IContentPreviewMintRequest {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_CONTENT_PREVIEW_ITEMS)
  @ArrayUnique()
  @IsEntityId({ each: true })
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
