import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString } from 'class-validator';

export class LinkResultsQueryDto {
  @ApiProperty({ description: 'Only links of this brand', required: false })
  @IsOptional()
  @IsEntityId()
  brandId?: string;

  @ApiProperty({ description: 'Only links of this post', required: false })
  @IsOptional()
  @IsEntityId()
  postId?: string;

  @ApiProperty({ description: 'Only links on this platform', required: false })
  @IsOptional()
  @IsString()
  platform?: string;

  @ApiProperty({ description: 'Only links of this campaign', required: false })
  @IsOptional()
  @IsString()
  campaignName?: string;

  @ApiProperty({
    description: 'First UTC day counted (YYYY-MM-DD)',
    example: '2026-10-01',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiProperty({
    description: 'Last UTC day counted, included (YYYY-MM-DD)',
    example: '2026-10-07',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  endDate?: string;
}
