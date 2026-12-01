import { creatorArticlePath } from '@genfeedai/contracts/constants';
import type { CreatorArticleTileProps } from '@props/content/creator.props';
import { Badge } from '@ui/primitives/badge';
import { focusRingClassName } from '@ui/primitives/focus-ring';
import { FileText } from 'lucide-react';
import Link from 'next/link';
import ArticleCover from './article-cover';

// The title sits on the article's own cover, so it stays light on dark in both
// themes, the same as the caption on a post tile.
const CAPTION_CLASS =
  'bg-gradient-to-t from-black/80 via-black/40 to-transparent text-white' /* design-system-allow-content-color -- overlay on the article's cover */;

/**
 * An article on the wall: its cover as a tile the size of a post's, the title
 * on it, and an Article mark where a post carries its platform.
 */
export default function CreatorArticleTile({
  article,
  handle,
}: CreatorArticleTileProps): React.ReactElement {
  const slug = article.slug || article.id;

  return (
    <Link
      aria-label={`Article: ${article.label}`}
      className={`group relative block aspect-[4/5] overflow-hidden rounded-lg bg-card outline-media ${focusRingClassName}`}
      href={creatorArticlePath(handle, slug)}
    >
      <span className="absolute inset-0 block transition-transform duration-500 group-hover:scale-105">
        <ArticleCover
          category={article.category}
          className="size-full"
          coverImageUrl={article.coverImageUrl}
          isCompact
          label={article.label}
          seed={slug}
        />
      </span>
      <Badge
        className="absolute left-2 top-2"
        icon={<FileText aria-hidden="true" className="size-3.5" />}
        isSolid
        shape="pill"
        value="Article"
        variant="secondary"
      />
      <span
        className={`absolute inset-x-0 bottom-0 flex flex-col gap-1 p-3 pt-12 ${CAPTION_CLASS}`}
      >
        <span className="line-clamp-3 text-sm font-semibold leading-snug">
          {article.label}
        </span>
        {article.readingTime ? (
          <span className="text-xs opacity-80">
            {article.readingTime} min read
          </span>
        ) : null}
      </span>
    </Link>
  );
}
