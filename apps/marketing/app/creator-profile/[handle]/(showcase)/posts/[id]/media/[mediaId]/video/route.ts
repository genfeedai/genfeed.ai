import { getCreatorPost } from '@creator/(showcase)/posts/[id]/post-loader';
import { isTrustedMediaSource } from '@data/post-media-rendition';
import { getPostMedia } from '@genfeedai/helpers/content/public-post.helper';

/**
 * A public post's video at a permanent address: `/@handle/posts/<post>/media/<media>/video`.
 *
 * A video's delivery link is signed and lasts about 15 to 20 minutes, but a
 * page that carries it (the homepage proof wall) is cached for much longer, so
 * the tile broke once the link in the cached HTML expired. This route reads the
 * public post again, so it only serves media the post lists as public, and
 * redirects to a freshly signed link. The edge keeps the redirect for five
 * minutes and a browser for one, so a link always has over half of its life left.
 */

interface PostVideoRouteProps {
  params: Promise<{
    handle: string;
    id: string;
    mediaId: string;
  }>;
}

const REDIRECT_CACHE_CONTROL = 'public, max-age=60, s-maxage=300';

export async function GET(
  _request: Request,
  { params }: PostVideoRouteProps,
): Promise<Response> {
  const { handle, id, mediaId } = await params;

  const result = await getCreatorPost(handle, id);
  const video = result
    ? getPostMedia(result.post.ingredients).find(
        (item) => item.kind === 'video' && item.id === mediaId,
      )
    : undefined;
  if (!video || !isTrustedMediaSource(video.url)) {
    return new Response('Video not found\n', {
      headers: {
        'Cache-Control': 'public, max-age=60',
        'Content-Type': 'text/plain; charset=utf-8',
      },
      status: 404,
    });
  }

  return new Response(null, {
    headers: {
      'Cache-Control': REDIRECT_CACHE_CONTROL,
      Location: video.url,
    },
    status: 302,
  });
}
