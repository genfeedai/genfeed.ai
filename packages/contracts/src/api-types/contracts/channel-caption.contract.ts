/**
 * Caption length rules for scheduler channels.
 *
 * Lengths are counted the way the channel counts them (`measurePlatformText`:
 * weighted on X, graphemes on Bluesky, code points elsewhere), so validation,
 * the preview and the publisher agree.
 *
 * `maxLength` is the standard length of a channel. A channel whose limit
 * depends on the connected account (X long posts need Premium) also declares
 * `extendedMaxLength`: a stand-alone post may run up to it and has no length
 * target, while a thread post or reply keeps `maxLength`. Only a caption past
 * the ceiling is an error. A warning is given only when the account is known
 * to have no long posts; the provider has the last word.
 */
import { CredentialPlatform } from '../..';
import type { ChannelValidationIssue } from './channel-setting-validation.contract';
import { measurePlatformText } from './platform-text-length.contract';

interface CaptionLimits {
  maxLength: number;
  extendedMaxLength?: number;
  maxHashtags?: number;
}

/** A hashtag the way a caption writes one: `#` and the word after it. */
export const HASHTAG_PATTERN = /#[\p{L}\p{N}_]+/gu;

export function countHashtags(text: string): number {
  return text.match(HASHTAG_PATTERN)?.length ?? 0;
}

/**
 * The hashtag rule a model prompt gives for a caption, as a clause to follow
 * "must" or a bare imperative. Every path that asks a model for a caption reads
 * it from the channel capability catalog (`caption.maxHashtags`), so one number
 * reaches every prompt.
 */
export function describeHashtagRule(maxHashtags: number): string {
  if (maxHashtags === 0) return 'use no hashtags';
  return `use at most ${maxHashtags} hashtag${maxHashtags === 1 ? '' : 's'}`;
}

/** The slice of a channel capability the caption rules read. */
interface CaptionRuleChannel {
  label: string;
  platform: string;
  caption: CaptionLimits & { required?: boolean };
}

/** The slice of a target's settings the caption rules read. */
interface CaptionRuleInput {
  caption?: string | null;
  /** What the channel says about the connected account; unset when unknown. */
  hasLongPosts?: boolean;
  media?: readonly unknown[];
}

/** X caption lengths: replies and thread posts keep `maxLength`. */
export const X_CAPTION_LIMITS = {
  extendedMaxLength: 25_000,
  maxLength: 280,
  required: true,
};

/** The longest caption a channel accepts: its extended ceiling, else its limit. */
export function getCaptionCeiling(caption: CaptionLimits): number {
  return caption.extendedMaxLength ?? caption.maxLength;
}

/** True when a stand-alone post may run past the standard length (X). */
export function hasOpenCaptionLength(caption: CaptionLimits): boolean {
  return getCaptionCeiling(caption) > caption.maxLength;
}

/**
 * How long a stand-alone post should be on such a channel. No number: the
 * ceiling must never become the target, and neither must the standard length.
 */
export const OPEN_POST_LENGTH =
  'whatever length the idea needs (a long post is fine when it earns it; never pad)';

/**
 * The length rule a model prompt gives for a stand-alone caption, as a clause
 * to follow "must".
 */
export function describeCaptionLengthRule(caption: CaptionLimits): string {
  return hasOpenCaptionLength(caption)
    ? `run to ${OPEN_POST_LENGTH}, following any length the brief or the brand voice asks for`
    : `stay within ${caption.maxLength} characters`;
}

export function validateCaption(
  input: CaptionRuleInput,
  capability: CaptionRuleChannel,
): ChannelValidationIssue[] {
  const caption = input.caption ?? '';
  const captionLength = measurePlatformText(caption, capability.platform);
  const errors: ChannelValidationIssue[] = [];

  if (capability.caption.required && caption.trim().length === 0) {
    errors.push({
      code: 'channel_target.caption_required',
      field: 'caption',
      message: `${capability.label} requires caption text.`,
      severity: 'error',
    });
  }

  // The caption is optional beside a photo or video, but it is all a Facebook
  // post without media has.
  if (
    capability.platform === CredentialPlatform.FACEBOOK &&
    !input.media?.length &&
    caption.trim().length === 0
  ) {
    errors.push({
      code: 'channel_target.caption_required',
      field: 'caption',
      message: `${capability.label} posts need text or media.`,
      severity: 'error',
    });
  }

  const ceiling = getCaptionCeiling(capability.caption);
  if (captionLength > ceiling) {
    errors.push({
      code: 'channel_target.caption_too_long',
      field: 'caption',
      message: `${capability.label} captions must be ${ceiling} characters or fewer.`,
      severity: 'error',
    });
  }

  return errors;
}

export function collectCaptionWarnings(
  input: CaptionRuleInput,
  capability: CaptionRuleChannel,
): ChannelValidationIssue[] {
  const warnings: ChannelValidationIssue[] = [];
  const caption = input.caption ?? '';
  const { extendedMaxLength, maxHashtags, maxLength } = capability.caption;

  if (input.hasLongPosts === false && extendedMaxLength !== undefined) {
    const captionLength = measurePlatformText(caption, capability.platform);
    if (captionLength > maxLength && captionLength <= extendedMaxLength) {
      warnings.push({
        code: 'channel_target.caption_over_standard_length',
        field: 'caption',
        message: `This ${capability.label} account does not have long posts, so ${capability.label} will probably refuse this post of ${captionLength} characters.`,
        severity: 'warning',
      });
    }
  }

  // A warning, not an error: what the channel does with one hashtag too many
  // has not been read back from a real publish.
  if (maxHashtags !== undefined) {
    const hashtagCount = countHashtags(caption);
    if (hashtagCount > maxHashtags) {
      warnings.push({
        code: 'channel_target.too_many_hashtags',
        field: 'caption',
        message: `${capability.label} allows at most ${maxHashtags} hashtag${maxHashtags === 1 ? '' : 's'} and this caption has ${hashtagCount}. Remove ${hashtagCount - maxHashtags}.`,
        severity: 'warning',
      });
    }
  }

  return warnings;
}
