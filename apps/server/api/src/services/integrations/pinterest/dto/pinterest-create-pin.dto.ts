import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Body of a pin created on a Pinterest board with the caller's token. */
export class PinterestCreatePinDto {
  @ApiProperty()
  @IsString()
  @MaxLength(4096)
  readonly accessToken!: string;

  @ApiProperty({ description: 'The Pinterest board id' })
  @IsString()
  @MaxLength(200)
  readonly boardId!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(2048)
  readonly imageUrl!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(500)
  readonly title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  readonly description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  readonly link?: string;
}
