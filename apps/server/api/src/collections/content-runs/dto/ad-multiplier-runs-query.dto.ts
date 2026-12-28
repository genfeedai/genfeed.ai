import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';

export class AdMultiplierRunsQueryDto {
  @ApiProperty()
  @IsEntityId()
  sourceVideoId!: string;
}
