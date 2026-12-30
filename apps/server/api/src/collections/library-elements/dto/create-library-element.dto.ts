import { CharacterAvailabilityDto } from '@api/collections/personas/dto/character-availability.dto';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { IsOmittable } from '@api/helpers/validation/is-omittable.validator';
import {
  LibraryElementType,
  PERSONA_HANDLE_PATTERN,
} from '@genfeedai/contracts';
import {
  MAX_CHARACTER_REFERENCES,
  MAX_LIBRARY_ELEMENT_DESCRIPTION_LENGTH,
} from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class CreateLibraryElementDto {
  @IsEnum(LibraryElementType)
  @ApiProperty({
    description: 'Location, style or prop',
    enum: LibraryElementType,
    enumName: 'LibraryElementType',
  })
  readonly type!: LibraryElementType;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @ApiProperty({ description: 'Display name', maxLength: 120 })
  readonly label!: string;

  @IsString()
  @Matches(PERSONA_HANDLE_PATTERN, {
    message:
      'Handle must be 2–32 characters of lowercase letters, numbers, hyphens, or underscores',
  })
  @ApiProperty({
    description:
      'Brand-unique @-mention handle, shared with characters (lowercase [a-z0-9-_], 2–32 chars)',
  })
  readonly handle!: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_LIBRARY_ELEMENT_DESCRIPTION_LENGTH)
  @ApiProperty({
    description:
      'Text added to the generation prompt when the element is used; null or blank means none',
    maxLength: MAX_LIBRARY_ELEMENT_DESCRIPTION_LENGTH,
    nullable: true,
    required: false,
    type: String,
  })
  readonly description?: string | null;

  @IsOmittable()
  @IsArray()
  @ArrayMaxSize(MAX_CHARACTER_REFERENCES)
  @ArrayUnique()
  @IsEntityId({ each: true })
  @ApiProperty({
    description:
      'Library images of the owning brand, in order. The first is the cover.',
    maxItems: MAX_CHARACTER_REFERENCES,
    required: false,
    type: [String],
  })
  readonly referenceIngredientIds?: string[];

  @IsOmittable()
  @IsEntityId()
  @ApiProperty({
    description:
      'The Library image the element is made from. It must be validated, and is the only reference file when referenceIngredientIds is omitted.',
    required: false,
    type: String,
  })
  readonly sourceIngredientId?: string;

  @IsOmittable()
  @IsObject()
  @ValidateNested()
  @Type(() => CharacterAvailabilityDto)
  @ApiProperty({
    description: 'Which brands can use the element (owning brand by default)',
    required: false,
    type: CharacterAvailabilityDto,
  })
  readonly availability?: CharacterAvailabilityDto;
}
