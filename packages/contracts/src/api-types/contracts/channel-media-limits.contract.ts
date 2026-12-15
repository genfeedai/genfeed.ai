import type { ChannelCapability } from './channel-capabilities.contract';

/**
 * The item limits a post's media must meet on a channel. A post of only images
 * follows the channel's photo limits when it has any: LinkedIn takes one video
 * but a carousel of twenty images.
 */
export function resolveChannelMediaLimits(
  capability: Pick<ChannelCapability, 'media'>,
  media: readonly { kind: string }[],
): { maxItems?: number; minItems?: number } {
  const isPhotoPost =
    media.length > 0 &&
    media.every((item) => item.kind === 'image' || item.kind === 'carousel');
  return (isPhotoPost && capability.media.images) || capability.media;
}
