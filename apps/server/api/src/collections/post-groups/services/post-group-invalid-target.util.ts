import type { ChannelTargetValidationResult } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import type { ChannelTargetInput } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';

/** Why a channel target was refused, in the validator's own words. */
export function describeInvalidTarget(
  target: Pick<ChannelTargetInput, 'credentialId' | 'platform'>,
  validation: ChannelTargetValidationResult,
): string {
  return (
    [...validation.errors, ...validation.warnings]
      .map((issue) => issue.message)
      .join('; ') ||
    `Target ${target.credentialId} on ${target.platform} failed validation.`
  );
}
