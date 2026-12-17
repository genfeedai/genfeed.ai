import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ArrayMaxSize, ArrayNotEmpty, IsArray } from 'class-validator';

export class ReleaseSpacingQueryDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsEntityId({ each: true })
  releaseIds!: string[];
}
