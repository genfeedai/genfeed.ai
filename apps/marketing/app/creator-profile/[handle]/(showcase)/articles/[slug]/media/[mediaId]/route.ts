import { isTrustedMediaSource } from '@data/post-media-rendition';
import type { PublicArticleMediaRouteProps } from '@props/content/public-article.props';
import { PublicService } from '@services/external/public.service';
import { getCreatorArticleCached } from '../../article-loader';

/**
 * A generation embedded in a public article, at a permanent address:
 * `/@handle/articles/<slug>/media/<media>`. The article page is cached for
 * longer than a signed delivery link lives, so it names this address and the
 * link is read fresh here. Only media the public article embeds is served.
 * The redirect is kept for a minute only, well inside the link's life.
 */
export async function GET(
  _request: Request,
  { params }: PublicArticleMediaRouteProps,
): Promise<Response> {
  const { handle, mediaId, slug } = await params;
  const article = await getCreatorArticleCached(handle, slug);
  const generations = article
    ? await PublicService.getInstance().findArticleGenerations(article.id)
    : [];

  const url = generations.find(
    (generation) => generation.id === mediaId,
  )?.ingredientUrl;
  if (!url || !isTrustedMediaSource(url)) {
    return new Response('Media not found\n', {
      headers: {
        'Cache-Control': 'public, max-age=60',
        'Content-Type': 'text/plain; charset=utf-8',
      },
      status: 404,
    });
  }

  return new Response(null, {
    headers: {
      'Cache-Control': 'public, max-age=60, s-maxage=60',
      Location: url,
    },
    status: 302,
  });
}
