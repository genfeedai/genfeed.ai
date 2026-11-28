import { TargetExecutionState } from '@genfeedai/contracts';
import {
  canCreatePostInExecutionState,
  canTransitionPostExecutionState,
  type PostExecutionActor,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { BadRequestException } from '@nestjs/common';

/** A stored state the enum does not know reads as a draft. */
export function resolveStoredExecutionState(
  value: unknown,
): TargetExecutionState {
  return Object.values(TargetExecutionState).includes(
    value as TargetExecutionState,
  )
    ? (value as TargetExecutionState)
    : TargetExecutionState.DRAFT;
}

/**
 * Refuse a move the transition table does not allow (#11692). The table is
 * `POST_EXECUTION_TRANSITIONS` in `@genfeedai/contracts`; every writer that
 * changes a post's state through the API reads it here.
 */
export function assertPostExecutionTransition(
  from: TargetExecutionState,
  to: TargetExecutionState,
  actor: PostExecutionActor,
): void {
  if (canTransitionPostExecutionState(from, to, actor)) {
    return;
  }
  throw new BadRequestException(
    actor === 'editor'
      ? `A post cannot be moved from ${from} to ${to} by an edit. The publisher sets publishing, published and failed once a post is sent.`
      : `A post cannot move from ${from} to ${to}.`,
  );
}

/** Refuse creating a post in a state only the publisher may set. */
export function assertPostCreatableInExecutionState(
  state: TargetExecutionState,
): void {
  if (canCreatePostInExecutionState(state)) {
    return;
  }
  throw new BadRequestException(
    `A post cannot be created as ${state}. Create it as a draft or schedule it; the publisher marks it published once it is sent.`,
  );
}
