type MediaItemLimits = { maxItems?: number; minItems?: number };

/**
 * The item limits a post's media must meet on a channel. A post of only images
 * follows the channel's photo limits when it has any: LinkedIn takes one video
 * but a carousel of twenty images.
 */
export function resolveChannelMediaLimits(
  capability: { media: MediaItemLimits & { images?: MediaItemLimits } },
  media: readonly { kind: string }[],
): MediaItemLimits {
  const isPhotoPost =
    media.length > 0 &&
    media.every((item) => item.kind === 'image' || item.kind === 'carousel');
  return (isPhotoPost && capability.media.images) || capability.media;
}
