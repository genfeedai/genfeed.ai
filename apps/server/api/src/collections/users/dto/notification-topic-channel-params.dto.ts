import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_TOPICS,
  type NotificationChannel,
  type NotificationTopic,
} from '@genfeedai/contracts/interfaces';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export class NotificationTopicChannelParamsDto {
  @ApiProperty({ enum: NOTIFICATION_TOPICS })
  @IsIn(NOTIFICATION_TOPICS)
  readonly topic!: NotificationTopic;

  @ApiProperty({ enum: NOTIFICATION_CHANNELS })
  @IsIn(NOTIFICATION_CHANNELS)
  readonly channel!: NotificationChannel;
}
