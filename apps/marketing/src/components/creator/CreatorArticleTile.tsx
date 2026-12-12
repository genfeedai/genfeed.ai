import {
  articleHandle,
  creatorArticlePath,
} from '@genfeedai/contracts/constants';
import type { CreatorArticleTileProps } from '@props/content/creator.props';
import { Badge } from '@ui/primitives/badge';
import { MetaLine } from '@ui/typography/meta-line';
import { FileText } from 'lucide-react';
import Link from 'next/link';
import ArticleCover from './article-cover';
import {
  CAPTION_CLASS,
  MEDIA_TILE_CLASS,
  PICTURE_CLASS,
} from './creator-tile.styles';

/**
 * An article as a card of the same frame as a post: the same 4:5 picture, the
 * same corner radius and outline, the same grid. The cover fills it and the
 * title sits on it, since an article has no text to show.
 */
export default function CreatorArticleTile({
  article,
  handle: profileHandle,
  isBylineVisible = false,
}: CreatorArticleTileProps): React.ReactElement {
  const handle = profileHandle ?? articleHandle(article.brand?.slug);
  const slug = article.slug || article.id;

  return (
    <Link
      aria-label={`Article: ${article.label}`}
      className={`${MEDIA_TILE_CLASS} group`}
      href={creatorArticlePath(handle, slug)}
    >
      <span className={PICTURE_CLASS}>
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
          <span className="text-xs opacity-80">
            <MetaLine
              isInline
              items={[
                isBylineVisible ? `@${handle}` : null,
                article.readingTime ? `${article.readingTime} min read` : null,
              ]}
            />
          </span>
        </span>
      </span>
    </Link>
  );
}
