import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class EditPostOnPlatformDto {
  @IsOptional()
  @IsString()
  @MaxLength(100_000)
  @ApiProperty({
    description:
      'The new body of the post. Left out keeps the text Genfeed holds.',
    required: false,
  })
  readonly description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  @ApiProperty({
    description:
      'The new title, on networks that keep a title next to the body. Left out keeps the stored title.',
    required: false,
  })
  readonly label?: string;
}
