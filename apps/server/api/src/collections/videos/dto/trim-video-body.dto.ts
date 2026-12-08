import { ApiProperty } from '@nestjs/swagger';
import { IsNumber } from 'class-validator';

/** Body of a video trim. The handler enforces the 2 to 15 second window. */
export class TrimVideoBodyDto {
  @ApiProperty({ minimum: 0 })
  @IsNumber({ allowInfinity: false, allowNaN: false })
  readonly startTime!: number;

  @ApiProperty()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  readonly endTime!: number;
}
