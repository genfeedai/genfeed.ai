import {
  getCaptionCeiling,
  X_CAPTION_LIMITS,
} from '@genfeedai/contracts/api-types/contracts/channel-caption.contract';
import type { AnnouncementChannel } from '@genfeedai/contracts/interfaces';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class BroadcastAnnouncementDto {
  @IsString()
  body!: string;

  @IsOptional()
  @IsString()
  @MaxLength(getCaptionCeiling(X_CAPTION_LIMITS))
  tweetText?: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsIn(['discord', 'twitter'], { each: true })
  channels!: AnnouncementChannel[];

  @IsOptional()
  @IsString()
  discordChannelId?: string;
}
