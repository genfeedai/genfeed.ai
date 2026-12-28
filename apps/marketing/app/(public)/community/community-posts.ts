import { getPostMedia } from '@genfeedai/helpers/content/public-post.helper';
import type { Post } from '@models/content/post.model';
import type { Brand } from '@models/organization/brand.model';
import type { CommunityPost } from '@props/content/creator.props';

/** How many posts lead the community page. */
export const COMMUNITY_HIGHLIGHT_COUNT = 3;

/**
 * Pairs each post with its creator. The listing names only the creator's
 * handle; the directory entry adds the picture for the tile. A post whose
 * creator has no handle has no page to link to, so it is left out.
 */
export function withCreators(
  posts: readonly Post[],
  directory: readonly Brand[],
): CommunityPost[] {
  const creators = new Map(directory.map((brand) => [brand.id, brand]));
  return posts.flatMap((post) => {
    const named = post.brand as Brand | undefined;
    const brand = named ? (creators.get(named.id) ?? named) : undefined;
    return brand?.slug ? [{ brand, handle: brand.slug, post }] : [];
  });
}

/** Posts whose picture or video can be shown now. */
export function withShownMedia(
  posts: readonly CommunityPost[],
): CommunityPost[] {
  return posts.filter(({ post }) => getPostMedia(post.ingredients).length > 0);
}

/**
 * The posts that lead the community page: the most viewed of the newest ones,
 * at most one per creator so nobody fills the row. Posts without measured
 * views follow, newest first.
 */
export function pickHighlights(
  posts: readonly CommunityPost[],
): CommunityPost[] {
  const ranked = [...posts].sort(
    (left, right) => (right.post.totalViews ?? 0) - (left.post.totalViews ?? 0),
  );
  const seen = new Set<string>();
  return ranked
    .filter(({ handle }) => {
      const isFirst = !seen.has(handle);
      seen.add(handle);
      return isFirst;
    })
    .slice(0, COMMUNITY_HIGHLIGHT_COUNT);
}
