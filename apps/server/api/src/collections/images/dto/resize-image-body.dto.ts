import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** Largest side a resize may ask for; 8K is 7680, so this is generous. */
export const RESIZE_MAX_SIDE_PX = 8192;

/** Body of an image resize. A missing side falls back to 1080x1920. */
export class ResizeImageBodyDto {
  @ApiPropertyOptional({ maximum: RESIZE_MAX_SIDE_PX, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(RESIZE_MAX_SIDE_PX)
  readonly width?: number;

  @ApiPropertyOptional({ maximum: RESIZE_MAX_SIDE_PX, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(RESIZE_MAX_SIDE_PX)
  readonly height?: number;
}
