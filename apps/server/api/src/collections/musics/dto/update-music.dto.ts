import { SERVER_OWNED_INGREDIENT_FIELDS } from '@api/collections/ingredients/dto/update-ingredient.dto';
import { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import { ApiProperty, OmitType, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class UpdateMusicDto extends PartialType(
  OmitType(CreateMusicDto, SERVER_OWNED_INGREDIENT_FIELDS),
) {
  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'Whether the music is marked as deleted',
    required: false,
  })
  readonly isDeleted?: boolean;
}
