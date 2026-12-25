import { isTrustedMediaSource } from '@data/post-media-rendition';
import type { Ingredient } from '@models/content/ingredient.model';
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
  let generations: Ingredient[];
  try {
    const article = await getCreatorArticleCached(handle, slug);
    generations = article
      ? await PublicService.getInstance().findArticleGenerations(article.id)
      : [];
  } catch {
    // The media may well exist: say so, and keep the answer out of every cache.
    return new Response('Media is temporarily unavailable\n', {
      headers: {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/plain; charset=utf-8',
        'Retry-After': '5',
      },
      status: 503,
    });
  }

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
