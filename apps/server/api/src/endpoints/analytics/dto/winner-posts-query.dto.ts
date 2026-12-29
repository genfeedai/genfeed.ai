import { AnalyticsDateRangeDto } from '@api/endpoints/analytics/dto/leaderboard-query.dto';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  WHAT_WORKED_FORMATS,
  type WhatWorkedFormat,
} from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

/** #5502 `GET /analytics/winners`: winners published in the range, optionally for one brand. */
export class WinnerPostsQueryDto extends AnalyticsDateRangeDto {
  @ApiProperty({
    description: 'Brand whose own posts are classified; omitted for all brands',
    required: false,
  })
  @IsOptional()
  @IsEntityId()
  brandId?: string;

  @ApiProperty({ description: 'Platform to filter by', required: false })
  @IsOptional()
  @IsString()
  platform?: string;

  @ApiProperty({
    description: 'Only winners whose first media is of this format',
    enum: WHAT_WORKED_FORMATS,
    required: false,
  })
  @IsOptional()
  @IsIn(WHAT_WORKED_FORMATS)
  format?: WhatWorkedFormat;

  @ApiProperty({
    default: 50,
    description: 'Number of winners to return, strongest first',
    maximum: 100,
    minimum: 1,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number = 50;
}
