import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class AnswerLiveCheckDto {
  @IsOptional()
  @IsEntityId()
  @ApiProperty({
    description:
      'Optional brand the post belongs to. A post of another brand is then not found.',
    required: false,
  })
  readonly brandId?: string;

  @IsBoolean()
  @ApiProperty({
    description:
      'True when the post is still on its network, false when it was deleted there.',
  })
  readonly isLive!: boolean;
}
