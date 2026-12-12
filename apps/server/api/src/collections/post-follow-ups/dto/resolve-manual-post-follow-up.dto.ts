import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export const MANUAL_FOLLOW_UP_OUTCOMES = ['posted', 'skipped'] as const;
export type ManualFollowUpOutcome = (typeof MANUAL_FOLLOW_UP_OUTCOMES)[number];

export class ResolveManualPostFollowUpDto {
  /** `posted` once the person sent it by hand; `skipped` to drop it. */
  @IsIn(MANUAL_FOLLOW_UP_OUTCOMES)
  @ApiProperty({ enum: MANUAL_FOLLOW_UP_OUTCOMES })
  readonly outcome!: ManualFollowUpOutcome;
}
