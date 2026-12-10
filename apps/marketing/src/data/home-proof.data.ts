import type { Article } from '@models/content/article.model';
import type { Post } from '@models/content/post.model';
import type { Brand } from '@models/organization/brand.model';
import { PublicService } from '@services/external/public.service';

/**
 * The homepage proof: posts that went out through Genfeed on our own brands,
 * and the latest articles on our own profile. They are read the way a public
 * profile reads them (the same service, the same models), so the homepage can
 * show them on the profile's own tiles.
 *
 * Only these brands are shown. A public post from any other brand is never
 * pulled in, so a customer's content cannot reach the homepage by accident.
 * A brand's id is public (the API exposes it on every post).
 */
export interface HomeProofBrand {
  id: string;
  name: string;
  /** Profile slug, which is also the handle in `/@handle/articles/slug`. */
  slug: string;
}

export const HOME_PROOF_BRANDS: readonly HomeProofBrand[] = [
  {
    id: 'wlr7k5gulg4kgjh1oxlqudn0',
    name: 'Shayla Monroe',
    slug: 'itsshaylamonroe',
  },
  { id: 'ttjs5s1oz7l71g89le8n64dk', name: 'Koro', slug: 'koropompom' },
  { id: 'wy5l3sjn6tnnty5bdx6fi0my', name: 'Vincent', slug: 'vincentshipsit' },
];

/** The brand whose articles are listed. */
export const HOME_PROOF_ARTICLE_BRAND = HOME_PROOF_BRANDS[2];

/** Posts shown per brand, so no one brand fills the row. */
export const HOME_PROOF_POSTS_PER_BRAND = 3;
export const HOME_PROOF_ARTICLE_COUNT = 3;

export interface HomeProofPosts {
  brand: Brand;
  /** The handle of the brand's public profile. */
  handle: string;
  posts: Post[];
}

export interface HomeProofData {
  articles: Article[];
  /** The handle the articles are listed under. */
  articleHandle: string;
  brands: HomeProofPosts[];
}

function postTime(post: Post): number {
  const time = new Date(post.publishedAt ?? post.createdAt).getTime();
  return Number.isNaN(time) ? 0 : time;
}

async function loadBrandPosts(
  entry: HomeProofBrand,
): Promise<HomeProofPosts | null> {
  try {
    const service = PublicService.getInstance();
    const brand = await service.findPublicProfileBySlug(entry.slug);
    if (!brand) {
      return null;
    }
    const page = await service.findPublicPostsPage({
      brand: entry.id,
      limit: HOME_PROOF_POSTS_PER_BRAND,
      page: 1,
    });
    return {
      brand,
      handle: brand.slug || entry.slug,
      posts: page.items.slice(0, HOME_PROOF_POSTS_PER_BRAND),
    };
  } catch {
    return null;
  }
}

async function loadArticles(): Promise<Article[]> {
  try {
    const page = await PublicService.getInstance().findPublicArticlesPage({
      brand: HOME_PROOF_ARTICLE_BRAND.id,
      limit: HOME_PROOF_ARTICLE_COUNT,
      page: 1,
      sortBy: 'publishedAt',
      sortOrder: 'desc',
    });
    return page.items.slice(0, HOME_PROOF_ARTICLE_COUNT);
  } catch {
    return [];
  }
}

/**
 * Real posts and articles, or nothing: a failed or empty answer returns empty
 * lists and the section is not rendered. A brand that fails to load is left
 * out; the others still show.
 */
export async function loadHomeProof(): Promise<HomeProofData> {
  const [brands, articles] = await Promise.all([
    Promise.all(HOME_PROOF_BRANDS.map(loadBrandPosts)),
    loadArticles(),
  ]);
  return {
    articleHandle: HOME_PROOF_ARTICLE_BRAND.slug,
    articles,
    brands: brands.filter((entry): entry is HomeProofPosts => entry !== null),
  };
}

/** Every post of every brand, newest first, each with the brand it belongs to. */
export function newestProofPosts(
  brands: readonly HomeProofPosts[],
): { brand: Brand; handle: string; post: Post }[] {
  return brands
    .flatMap(({ brand, handle, posts }) =>
      posts.map((post) => ({ brand, handle, post })),
    )
    .sort((a, b) => postTime(b.post) - postTime(a.post));
}
