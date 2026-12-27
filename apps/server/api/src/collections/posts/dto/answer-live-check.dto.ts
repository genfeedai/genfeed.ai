import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class AnswerLiveCheckDto {
  @IsBoolean()
  @ApiProperty({
    description:
      'True when the post is still on its network, false when it was deleted there.',
  })
  readonly isLive!: boolean;
}
