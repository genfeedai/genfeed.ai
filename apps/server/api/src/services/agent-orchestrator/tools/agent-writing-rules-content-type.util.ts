/**
 * What a caller names when it is about to make media, and the copy it writes
 * for it. An image has no copy of its own, so it names no kind.
 */
const COPY_KIND_BY_MEDIA_KIND: Readonly<Record<string, string | undefined>> = {
  caption: 'post',
  image: undefined,
  reel: 'video-script',
  social_post: 'post',
  video: 'video-script',
};

/**
 * `get_brand_context` takes the kind of copy the caller will write, but a
 * caller making a video or a picture names that instead, and its closed
 * contract refused the whole call. Read the copy kind it means.
 */
export function nameWritingRulesContentType(
  toolName: string,
  parameters: Record<string, unknown>,
): Record<string, unknown> {
  const { contentType, ...rest } = parameters;
  if (
    toolName !== 'get_brand_context' ||
    typeof contentType !== 'string' ||
    !Object.hasOwn(COPY_KIND_BY_MEDIA_KIND, contentType)
  ) {
    return parameters;
  }
  const copyKind = COPY_KIND_BY_MEDIA_KIND[contentType];
  return copyKind ? { ...rest, contentType: copyKind } : rest;
}
