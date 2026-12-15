import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class EditPostOnPlatformDto {
  @IsOptional()
  @IsEntityId()
  @ApiProperty({
    description:
      'Optional brand the post belongs to. A post of another brand is then not found.',
    required: false,
  })
  readonly brandId?: string;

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
      'The new title, on networks that keep a title next to the body (or when localOnly is true). Left out keeps the stored title.',
    required: false,
  })
  readonly label?: string;

  @IsOptional()
  @IsBoolean()
  @ApiProperty({
    description:
      'When true, update only Genfeed’s stored copy without calling the social network (for posts edited manually on X, Instagram or another network). Default false.',
    required: false,
  })
  readonly localOnly?: boolean;
}
