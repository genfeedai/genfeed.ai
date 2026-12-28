import { CharacterReferenceBrandDto } from '@api/collections/personas/dto/character-references.dto';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Query of `GET` and body of `POST /personas/:id/merge`. */
export class MergeCharacterDto extends CharacterReferenceBrandDto {
  @IsEntityId()
  @ApiProperty({
    description:
      'The duplicate. Its pictures and everything made with it move to the character in the path, then it is deleted.',
  })
  readonly duplicateId!: string;
}

/** Query of `GET /personas/similar`. */
export class SimilarCharactersDto extends CharacterReferenceBrandDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @ApiProperty({ description: 'Name of the new character', required: false })
  readonly label?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @ApiProperty({ description: 'Handle of the new character', required: false })
  readonly handle?: string;
}
