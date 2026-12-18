import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class UpdateChannelVideoSettingDto {
  @IsBoolean()
  @ApiProperty({
    description:
      "Automatically convert videos that are over this channel's limits",
  })
  readonly isAutoConvertEnabled!: boolean;
}
