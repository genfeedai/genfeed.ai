import { getCreatorPost } from '@creator/(showcase)/posts/[id]/post-loader';
import {
  isTrustedMediaSource,
  parsePostMediaFile,
} from '@data/post-media-rendition';
import { webpRenditionResponse } from '@data/webp-rendition';
import { getPostMedia } from '@genfeedai/helpers/content/public-post.helper';

/**
 * A public post's image at a permanent address: `/@handle/posts/<post>/media/<media>/640.webp`.
 *
 * Post media is delivered through signed grants that expire, and the originals
 * are multi-megabyte PNGs shown as small tiles (#11617). This route finds the
 * picture through the public post, so it only ever serves media the post lists
 * as public, fetches a fresh grant, and answers with a resized WebP the CDN can
 * keep. Nothing here accepts a media id that the public post does not carry.
 */

interface PostMediaRouteProps {
  params: Promise<{
    file: string;
    handle: string;
    id: string;
    mediaId: string;
  }>;
}

const NOT_FOUND_HEADERS = {
  'Cache-Control': 'public, max-age=60',
  'Content-Type': 'text/plain; charset=utf-8',
};

function notFound(): Response {
  return new Response('Image not found\n', {
    headers: NOT_FOUND_HEADERS,
    status: 404,
  });
}

export async function GET(
  _request: Request,
  { params }: PostMediaRouteProps,
): Promise<Response> {
  const { file, handle, id, mediaId } = await params;
  const width = parsePostMediaFile(file);
  if (!width) {
    return notFound();
  }

  const result = await getCreatorPost(handle, id);
  const image = result
    ? getPostMedia(result.post.ingredients).find(
        (item) => item.kind === 'image' && item.id === mediaId,
      )
    : undefined;
  if (!image || !isTrustedMediaSource(image.url)) {
    return notFound();
  }

  return await webpRenditionResponse(image.url, width);
}
