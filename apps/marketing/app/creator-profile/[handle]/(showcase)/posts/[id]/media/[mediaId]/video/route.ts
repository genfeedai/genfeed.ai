import { getCreatorPost } from '@creator/(showcase)/posts/[id]/post-loader';
import { freshMediaRedirect } from '@data/fresh-media-redirect';
import { getPostMedia } from '@genfeedai/helpers/content/public-post.helper';

/**
 * A public post's video at a permanent address: `/@handle/posts/<post>/media/<media>/video`.
 *
 * A video's delivery link is signed and lasts about 15 to 20 minutes, but a
 * page that carries it (the homepage proof wall, the post's own page) is cached
 * for much longer, so the video broke once the link in the cached HTML expired.
 * This route reads the public post again, so it only serves media the post
 * lists as public, and redirects to a freshly signed link.
 */

interface PostVideoRouteProps {
  params: Promise<{
    handle: string;
    id: string;
    mediaId: string;
  }>;
}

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

  return freshMediaRedirect(video?.url);
}
