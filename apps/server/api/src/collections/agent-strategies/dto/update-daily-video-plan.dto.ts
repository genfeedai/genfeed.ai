import {
  AGENT_VIDEO_PRESETS,
  type AgentVideoPreset,
  MAX_AGENT_VIDEOS_PER_DAY,
} from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

/** What a connected agent may change on a content agent: its daily video plan. */
export class UpdateDailyVideoPlanDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  @ApiProperty({
    description: 'Credits the agent may spend per day, on everything it makes',
    required: false,
  })
  dailyCreditBudget?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_AGENT_VIDEOS_PER_DAY)
  @ApiProperty({
    description: 'Videos to create per day for review. 0 turns them off',
    required: false,
  })
  videosPerDay?: number;

  @IsOptional()
  @IsIn(AGENT_VIDEO_PRESETS)
  @ApiProperty({
    description: 'Visual style the daily videos follow',
    enum: AGENT_VIDEO_PRESETS,
    enumName: 'AgentVideoPreset',
    required: false,
  })
  videoPreset?: AgentVideoPreset;
}
