const VIDEO_CONTENT_TYPES = new Set(['reel', 'short', 'video']);
const VIDEO_FILE_PATTERN = /\.(?:m3u8|m4v|mov|mp4|webm)(?:[?#]|$)/i;

/**
 * The platform's own link to a post's cover picture. A provider that has no
 * thumbnail for a video may hand back the video file instead; that is not a
 * cover, so it is left out.
 */
export function readPostCoverUrl(post: {
  contentType?: string | null;
  mediaUrls?: readonly string[] | null;
  thumbnailUrl?: string | null;
}): string | null {
  const isVideo = VIDEO_CONTENT_TYPES.has(
    (post.contentType ?? '').toLowerCase(),
  );
  const cover =
    post.thumbnailUrl ?? (isVideo ? null : (post.mediaUrls?.[0] ?? null));
  if (!cover || VIDEO_FILE_PATTERN.test(cover)) return null;
  return isVideo && post.mediaUrls?.includes(cover) ? null : cover;
}
