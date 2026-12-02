import type { CreatorFeedProps } from '@props/content/creator.props';
import CreatorArticleTile from './CreatorArticleTile';
import CreatorWallTile from './CreatorWallTile';

/**
 * The creator's wall: posts and articles as one masonry grid, newest first,
 * one column on a phone. Posts are portrait and articles landscape, so each
 * tile keeps its own shape and the columns fill from the top. The order comes
 * from the caller, which merges the two lists.
 *
 * CSS columns, not the client-side `Masonry`: the wall is server-rendered, and
 * `Masonry` sets its column count after hydration, which would paint one
 * column first and then jump on a wide screen.
 */
export default function CreatorFeed({
  brand,
  handle,
  items,
}: CreatorFeedProps): React.ReactElement | null {
  if (items.length === 0) {
    return null;
  }

  return (
    <ul className="columns-1 gap-1.5 sm:columns-2 md:columns-3 lg:columns-4">
      {items.map((item) => (
        <li
          className="mb-1.5 break-inside-avoid"
          key={item.kind === 'post' ? item.post.id : item.article.id}
        >
          {item.kind === 'post' ? (
            <CreatorWallTile brand={brand} handle={handle} post={item.post} />
          ) : (
            <CreatorArticleTile article={item.article} handle={handle} />
          )}
        </li>
      ))}
    </ul>
  );
}
