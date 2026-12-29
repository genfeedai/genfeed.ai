import { getChannelCapability } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import {
  getCaptionCeiling,
  hasOpenCaptionLength,
  OPEN_POST_LENGTH,
} from '@genfeedai/contracts/api-types/contracts/channel-caption.contract';
import { isWeightedPlatformLength } from '@genfeedai/contracts/api-types/contracts/platform-text-length.contract';

/**
 * The longest text the channel takes: the ceiling for a stand-alone post, the
 * standard length for a thread post. Undefined when the channel has none.
 */
export function getPlatformTextLimit(
  platform: string,
  isThread = false,
): number | undefined {
  const caption = getChannelCapability(platform)?.caption;
  if (!caption) return undefined;
  return isThread ? caption.maxLength : getCaptionCeiling(caption);
}

/**
 * The length rule to put in a generation or rewrite prompt, or undefined when
 * the channel has no known limit. Without `maxLength` it is the rule for a
 * stand-alone post, which names no number where the channel allows long posts.
 */
export function describePlatformTextLimit(
  platform: string,
  maxLength?: number,
): string | undefined {
  let limit = maxLength;
  if (limit === undefined) {
    const caption = getChannelCapability(platform)?.caption;
    if (!caption) return undefined;
    if (hasOpenCaptionLength(caption)) return OPEN_POST_LENGTH;
    limit = caption.maxLength;
  }
  return isWeightedPlatformLength(platform)
    ? `${limit} characters max as X counts them (each link counts 23, each emoji or CJK character counts 2)`
    : `${limit} characters max`;
}
