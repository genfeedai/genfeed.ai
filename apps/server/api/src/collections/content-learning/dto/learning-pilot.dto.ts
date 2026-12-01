import { LearningMutationDto } from '@api/collections/content-learning/dto/learning-control.dto';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsISO8601,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

/** A timestamp names its offset, so the frozen window is the same on every host. */
const HAS_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const PILOT_ARMS = ['baseline-v1', 'question-example-v1', 'proof-steps-v1'];

/** Superadmin: freeze a private pilot for one tenant account's candidate policy. */
export class LearningPilotPreregisterDto {
  @IsString() @MinLength(1) @MaxLength(256) cellKey!: string;
  @IsString() @MinLength(1) @MaxLength(256) candidateId!: string;
  @IsString() @MaxLength(256) controlId!: string;
  @IsISO8601() @Matches(HAS_OFFSET) startAt!: string;
  @IsISO8601() @Matches(HAS_OFFSET) endAt!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @ArrayUnique()
  @IsIn(PILOT_ARMS, { each: true })
  approvedArmIds!: string[];
  @IsUUID() requestId!: string;
}

/** Owner: consent to a preregistered pilot. */
export class LearningPilotEnrollDto extends LearningMutationDto {
  @IsString() @MinLength(1) @MaxLength(256) noticeVersion!: string;
}

/** Owner or admin withdraws; a superadmin cancels. */
export class LearningPilotStopDto extends LearningMutationDto {
  @IsString() @MinLength(1) @MaxLength(256) reason!: string;
}
