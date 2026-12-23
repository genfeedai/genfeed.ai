import { freshMediaRedirect } from '@data/fresh-media-redirect';
import type { PublicArticleMediaRouteProps } from '@props/content/public-article.props';
import { PublicService } from '@services/external/public.service';
import { getCreatorArticleCached } from '../../article-loader';

/**
 * A generation embedded in a public article, at a permanent address:
 * `/@handle/articles/<slug>/media/<media>`. The article page is cached for
 * longer than a signed delivery link lives, so it names this address and the
 * link is read fresh here. Only media the public article embeds is served.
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

  return freshMediaRedirect(
    generations.find((generation) => generation.id === mediaId)?.ingredientUrl,
  );
}
