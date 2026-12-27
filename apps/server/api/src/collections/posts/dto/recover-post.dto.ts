import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';

export class RecoverPostDto {
  @ApiProperty({ minimum: 0, description: 'The price shown for this draft.' })
  @IsInt()
  @Min(0)
  readonly credits!: number;

  @ApiProperty({
    description:
      'Opaque version of the post and draft history shown with the price.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  readonly version!: string;
}
