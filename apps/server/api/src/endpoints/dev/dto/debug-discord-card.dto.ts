import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';

/** Body of the development Discord card test. */
export class DebugDiscordCardDto {
  @ApiProperty({
    description: 'An ingredient of the caller organization to send as a card',
  })
  @IsEntityId()
  ingredientId!: string;
}
