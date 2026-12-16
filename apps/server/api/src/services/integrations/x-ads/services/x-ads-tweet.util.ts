import type {
  XAdsTweet,
  XAdsTweetMediaWireShape,
  XAdsTweetWireShape,
} from '@api/services/integrations/x-ads/interfaces/x-ads.interface';

/**
 * X lists every media item, with its real type, only in `extended_entities`.
 * `entities` holds the first item alone, so it is the fallback.
 */
function readFirstMedia(
  wire: XAdsTweetWireShape,
): XAdsTweetMediaWireShape | undefined {
  return wire.extended_entities?.media?.[0] ?? wire.entities?.media?.[0];
}

export function mapWireTweet(wire: XAdsTweetWireShape): XAdsTweet {
  const media = readFirstMedia(wire);
  const mediaUrl = media?.media_url_https ?? undefined;
  const isVideo = media?.type === 'video' || media?.type === 'animated_gif';

  return {
    id: wire.id_str,
    imageUrl: isVideo ? undefined : mediaUrl,
    linkUrl: wire.entities?.urls?.[0]?.expanded_url ?? undefined,
    name: wire.name ?? undefined,
    text: wire.full_text ?? undefined,
    // For a video this address is its poster frame.
    thumbnailUrl: mediaUrl,
    videoId: isVideo ? media?.id_str : undefined,
  };
}
