import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsISO8601, Min } from 'class-validator';

export class RecoverPostDto {
  @ApiProperty({ minimum: 0, description: 'The price shown for this draft.' })
  @IsInt()
  @Min(0)
  readonly credits!: number;

  @ApiProperty({
    description: 'Version of the stopped post shown with the price.',
  })
  @IsISO8601()
  readonly version!: string;
}
