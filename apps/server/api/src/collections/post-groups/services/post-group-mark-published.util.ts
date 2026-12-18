import type { SchedulerPostTarget } from '@api/collections/post-groups/services/post-group.types';
import { TargetExecutionState } from '@genfeedai/contracts';
import type { UpdateChannelTargetInput } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  isManualPostErrorCode,
  parseXQuotedPostId,
} from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';

/**
 * A caller that marks a target published says it is live. Without a publish
 * time the row would read as a draft waiting on the provider, so it gets one.
 */
export function withPublishTime(
  existing: SchedulerPostTarget,
  input: UpdateChannelTargetInput,
): UpdateChannelTargetInput {
  if (
    input.executionState !== TargetExecutionState.PUBLISHED ||
    input.publishedAt ||
    existing.publishedAt
  ) {
    return input;
  }
  return { ...input, publishedAt: new Date().toISOString() };
}

/**
 * Marking a quote the person posted by hand as published: when they give the
 * link, its post id becomes the external id so analytics can find the post.
 */
export function completeManualPostUpdate(
  existing: SchedulerPostTarget,
  input: UpdateChannelTargetInput,
): UpdateChannelTargetInput {
  const error = existing.targetError;
  const isManualPost =
    existing.targetExecutionState === TargetExecutionState.FAILED &&
    error !== null &&
    typeof error === 'object' &&
    !Array.isArray(error) &&
    isManualPostErrorCode(
      typeof error.code === 'string' ? error.code : undefined,
    );
  if (
    !isManualPost ||
    input.executionState !== TargetExecutionState.PUBLISHED
  ) {
    return input;
  }
  const postId = input.url ? parseXQuotedPostId(input.url) : undefined;
  const externalProviderId = input.externalProviderId ?? postId;
  // A bare id is not a link anyone can open, so keep the post by its X address.
  const url =
    postId && input.url?.trim() === postId
      ? `https://x.com/i/web/status/${postId}`
      : input.url;
  return {
    ...input,
    ...(url ? { url } : {}),
    ...(externalProviderId ? { externalProviderId } : {}),
  };
}
