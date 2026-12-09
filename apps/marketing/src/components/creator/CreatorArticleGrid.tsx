import type { CreatorArticleGridProps } from '@props/content/creator.props';
import CreatorArticleTile from './CreatorArticleTile';
import CreatorTileGrid from './CreatorTileGrid';

/** Every article list, on the same tile and the same grid as the profile. */
export default function CreatorArticleGrid({
  articles,
  handle,
  isBylineVisible = false,
}: CreatorArticleGridProps): React.ReactElement | null {
  if (articles.length === 0) {
    return null;
  }

  return (
    <CreatorTileGrid isWide>
      {articles.map((article) => (
        <CreatorArticleTile
          article={article}
          handle={handle}
          isBylineVisible={isBylineVisible}
          key={article.id}
        />
      ))}
    </CreatorTileGrid>
  );
}
