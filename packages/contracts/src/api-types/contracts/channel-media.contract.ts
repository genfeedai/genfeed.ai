import { CredentialPlatform } from '../..';
import type { ChannelValidationIssue } from './channel-setting-validation.contract';
import { YOUTUBE_IMAGE_POSTS_OFF } from './youtube-publishing.contract';

interface MediaLimits {
  maxItems?: number;
  minItems?: number;
}

/** The parts of a channel capability that the media rules read. */
interface MediaCapability {
  label: string;
  media: MediaLimits & { images?: MediaLimits; kinds: readonly string[] };
  platform: CredentialPlatform;
}

/** Checks the number and kinds of media a post carries against its channel. */
export function validateMedia(
  media: readonly { kind: string }[],
  capability: MediaCapability,
): ChannelValidationIssue[] {
  const isImagePost =
    media.length > 0 &&
    media.every((item) => item.kind === 'image' || item.kind === 'carousel');
  if (capability.platform === CredentialPlatform.YOUTUBE && isImagePost) {
    return [YOUTUBE_IMAGE_POSTS_OFF];
  }

  const errors: ChannelValidationIssue[] = [];
  // A post of only images follows the channel's photo limits when it has any.
  const limits =
    capability.media.images && isImagePost
      ? capability.media.images
      : capability.media;

  if (typeof limits.minItems === 'number' && media.length < limits.minItems) {
    errors.push({
      code: 'channel_target.media_required',
      field: 'media',
      message: `${capability.label} requires at least ${limits.minItems} media item(s).`,
      severity: 'error',
    });
  }

  if (typeof limits.maxItems === 'number' && media.length > limits.maxItems) {
    errors.push({
      code: 'channel_target.too_many_media_items',
      field: 'media',
      message: `${capability.label} allows at most ${limits.maxItems} media item(s).`,
      severity: 'error',
    });
  }

  const supportedKinds = new Set(capability.media.kinds);
  for (const [index, item] of media.entries()) {
    if (!supportedKinds.has(item.kind)) {
      errors.push({
        code: 'channel_target.unsupported_media_kind',
        field: `media.${index}.kind`,
        message: `${capability.label} does not support ${item.kind} media.`,
        severity: 'error',
      });
    }
  }

  return errors;
}
