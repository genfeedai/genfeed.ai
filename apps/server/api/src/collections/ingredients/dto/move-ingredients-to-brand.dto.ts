import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { LIBRARY_BULK_MOVE_LIMIT } from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray } from 'class-validator';

export class MoveIngredientsToBrandDto {
  @ApiProperty({
    description: `Assets to move, at most ${LIBRARY_BULK_MOVE_LIMIT} per request`,
    maxItems: LIBRARY_BULK_MOVE_LIMIT,
    type: [String],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(LIBRARY_BULK_MOVE_LIMIT, {
    message: `A move can take at most ${LIBRARY_BULK_MOVE_LIMIT} assets`,
  })
  @IsEntityId({ each: true })
  readonly ids!: string[];

  @ApiProperty({
    description:
      'The brand to move the assets to. It may belong to another organization the member belongs to; the assets then move to that organization.',
  })
  @IsEntityId()
  readonly targetBrandId!: string;
}
