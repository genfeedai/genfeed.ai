import type { CreatorArticleGridProps } from '@props/content/creator.props';
import Masonry from '@ui/display/masonry/Masonry';
import CreatorArticleCard from './CreatorArticleCard';

export default function CreatorArticleGrid({
  articles,
  handle,
  isBylineVisible = false,
}: CreatorArticleGridProps): React.ReactElement | null {
  if (articles.length === 0) {
    return null;
  }

  return (
    <Masonry gap={16} isList maxColumns={3} minColumnWidth={280}>
      {articles.map((article) => (
        <CreatorArticleCard
          article={article}
          handle={handle}
          isBylineVisible={isBylineVisible}
          key={article.id}
        />
      ))}
    </Masonry>
  );
}
