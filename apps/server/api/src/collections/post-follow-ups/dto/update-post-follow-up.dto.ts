import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { PostFollowUpMissedTimePolicy } from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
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
  ValidateIf,
} from 'class-validator';

const MAX_DELAY_MINUTES = 60 * 24 * 31;

/**
 * What can change on a follow-up that has not published. The source and the
 * action stay: a different source or action is a different follow-up. Any
 * change clears the approval, so the person reviews what will actually go out.
 */
export class UpdatePostFollowUpDto {
  @IsOptional()
  @IsEntityId()
  @ApiProperty({ required: false })
  readonly destinationCredentialId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  @ApiProperty({ required: false })
  readonly commentary?: string;

  /** A new reviewed time; `null` switches to a delay. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsDateString()
  @ApiProperty({ nullable: true, required: false })
  readonly scheduledAt?: string | null;

  /** A new delay; `null` switches to a reviewed time. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_DELAY_MINUTES)
  @ApiProperty({ nullable: true, required: false })
  readonly delayMinutes?: number | null;

  @IsOptional()
  @IsEnum(PostFollowUpMissedTimePolicy)
  @ApiProperty({ enum: PostFollowUpMissedTimePolicy, required: false })
  readonly missedTimePolicy?: PostFollowUpMissedTimePolicy;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(MAX_DELAY_MINUTES)
  @ApiProperty({ nullable: true, required: false })
  readonly missedTimeWindowMinutes?: number | null;
}
