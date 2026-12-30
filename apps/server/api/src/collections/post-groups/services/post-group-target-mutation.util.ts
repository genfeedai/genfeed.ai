import type { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import type { PostLifecycleMutation } from '@api/index';
import { CredentialPlatform } from '@genfeedai/contracts';
import type { UpdateChannelTargetInput } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  normalizeChannelTargetSettings,
  resolveQuoteTweetId,
} from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import { Prisma } from '@genfeedai/prisma';

/** The columns one edit of a channel target writes. */
export function buildTargetMutation(
  input: UpdateChannelTargetInput,
  platform: string,
  isManualRetry: boolean,
  validation: ReturnType<PostGroupContractService['validateTargetUpdate']>,
  contractService: PostGroupContractService,
): PostLifecycleMutation {
  return {
    ...(isManualRetry && { lastAttemptAt: null, retryCount: 0 }),
    ...(input.attachments !== undefined && {
      targetAttachments: contractService.toJson(input.attachments),
    }),
    ...(input.externalProviderId !== undefined && {
      externalId: input.externalProviderId,
    }),
    ...(input.externalShortcode !== undefined && {
      externalShortcode: input.externalShortcode,
    }),
    ...(input.idempotencyKey !== undefined && {
      targetIdempotencyKey: input.idempotencyKey,
    }),
    ...(input.lastAttemptAt !== undefined && {
      lastAttemptAt: contractService.toDate(input.lastAttemptAt),
    }),
    ...(input.order !== undefined && { order: input.order }),
    ...(input.publishedAt !== undefined && {
      publishedAt: contractService.toDate(input.publishedAt),
    }),
    ...(input.readiness !== undefined && {
      targetReadiness: input.readiness
        ? contractService.toJson(input.readiness)
        : Prisma.JsonNull,
    }),
    ...(input.retryCount !== undefined && { retryCount: input.retryCount }),
    ...(input.scheduledDate !== undefined && {
      scheduledDate: contractService.toDate(input.scheduledDate),
    }),
    // Settings are replaced as a whole, so the quoted post follows them: a
    // write without one clears the quote.
    ...(input.settings !== undefined && {
      ...(platform === CredentialPlatform.TWITTER && {
        quoteTweetId: resolveQuoteTweetId(
          platform,
          normalizeChannelTargetSettings(platform, input.settings),
        ),
      }),
      targetSettings: contractService.toJson(
        normalizeChannelTargetSettings(platform, input.settings),
      ),
    }),
    ...(input.visibility !== undefined && { visibility: input.visibility }),
    ...(input.timezone !== undefined && { timezone: input.timezone }),
    ...(input.url !== undefined && { url: input.url }),
    ...(input.validationIssues !== undefined && {
      targetValidationIssues: input.validationIssues,
    }),
    ...(input.validationState !== undefined && {
      targetValidationState: input.validationState,
    }),
    ...(validation && {
      targetValidationIssues: contractService.validationIssues(validation),
      targetValidationState: validation.validationState,
    }),
  };
}
