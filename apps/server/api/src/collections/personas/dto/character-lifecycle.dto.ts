import { CharacterReferenceBrandDto } from '@api/collections/personas/dto/character-references.dto';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';

/** Query of `GET` and body of `POST /personas/:id/merge`. */
export class MergeCharacterDto extends CharacterReferenceBrandDto {
  @IsEntityId()
  @ApiProperty({
    description:
      'The duplicate. Its pictures and everything made with it move to the character in the path, then it is deleted.',
  })
  readonly duplicateId!: string;
}
