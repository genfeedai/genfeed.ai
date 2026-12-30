import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ReviewRejectionReason } from '@genfeedai/contracts';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
} from 'class-validator';

export enum TurboRunAction {
  APPROVE = 'approve',
  REJECT = 'reject',
  REQUEST_CHANGES = 'request_changes',
}

/**
 * A bulk action is a select-all over one review run, and a run itself holds
 * at most `CreateTurboRunDto.count` (`@Max(100)`) items — so 100 covers every real
 * select-all while keeping the per-item write loop bounded.
 */
export const MAX_TURBO_RUN_ACTION_ITEMS = 100;

/** More accounts than any brand connects, and few enough for one transaction. */
export const MAX_TURBO_RUN_ACTION_ACCOUNTS = 25;

export class TurboRunActionDto {
  @IsArray()
  @ArrayMaxSize(MAX_TURBO_RUN_ACTION_ITEMS)
  @IsString({ each: true })
  itemIds!: string[];

  @IsOptional()
  @IsString()
  feedback?: string;

  /** Read for `reject` only. */
  @IsOptional()
  @IsIn(Object.values(ReviewRejectionReason))
  rejectionReason?: ReviewRejectionReason;

  /** When the drafts go out instead. Read for `approve` only. */
  @IsOptional()
  @IsDateString({ strict: true })
  scheduledDate?: string;

  /**
   * The accounts each draft goes to, one post per account. Needs
   * `scheduledDate`. Read for `approve` only.
   */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_TURBO_RUN_ACTION_ACCOUNTS)
  @ArrayUnique()
  @IsEntityId({ each: true })
  credentialIds?: string[];

  @IsEnum(TurboRunAction)
  action!: TurboRunAction;
}
