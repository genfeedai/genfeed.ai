import { RESIZE_MAX_SIDE_PX } from '@api/collections/images/dto/resize-image-body.dto';
import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

/** Body of a video resize. */
export class ResizeVideoBodyDto {
  @ApiProperty({ maximum: RESIZE_MAX_SIDE_PX, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(RESIZE_MAX_SIDE_PX)
  readonly width!: number;

  @ApiProperty({ maximum: RESIZE_MAX_SIDE_PX, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(RESIZE_MAX_SIDE_PX)
  readonly height!: number;
}
