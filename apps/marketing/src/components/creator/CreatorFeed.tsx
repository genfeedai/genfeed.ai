import type { CreatorFeedProps } from '@props/content/creator.props';
import CreatorArticleTile from './CreatorArticleTile';
import CreatorWallTile from './CreatorWallTile';

/**
 * The creator's wall: posts and articles as one grid of same-size tiles,
 * newest first. The order comes from the caller, which merges the two lists.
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
    <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((item) => (
        <li key={item.kind === 'post' ? item.post.id : item.article.id}>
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
