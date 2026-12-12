import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  PostFollowUpAction,
  PostFollowUpMissedTimePolicy,
} from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Longest delay: a month, so a plan cannot park for a year. */
const MAX_DELAY_MINUTES = 60 * 24 * 31;

export class CreatePostFollowUpDto {
  /** The post target the follow-up acts on once it is live. */
  @IsEntityId()
  @ApiProperty()
  readonly sourcePostId!: string;

  /** The connected account that publishes the follow-up. */
  @IsEntityId()
  @ApiProperty()
  readonly destinationCredentialId!: string;

  @IsEnum(PostFollowUpAction)
  @ApiProperty({ enum: PostFollowUpAction })
  readonly action!: PostFollowUpAction;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  @ApiProperty({ required: false })
  readonly commentary?: string;

  /** A reviewed time. Wins over a delay. */
  @IsOptional()
  @IsDateString()
  @ApiProperty({ required: false })
  readonly scheduledAt?: string;

  /** Minutes after the source goes live. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_DELAY_MINUTES)
  @ApiProperty({ required: false })
  readonly delayMinutes?: number;

  @IsOptional()
  @IsEnum(PostFollowUpMissedTimePolicy)
  @ApiProperty({ enum: PostFollowUpMissedTimePolicy, required: false })
  readonly missedTimePolicy?: PostFollowUpMissedTimePolicy;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_DELAY_MINUTES)
  @ApiProperty({ required: false })
  readonly missedTimeWindowMinutes?: number;

  /** A retry with the same key returns the follow-up it already made. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @ApiProperty({ required: false })
  readonly idempotencyKey?: string;
}
