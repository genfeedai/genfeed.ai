import { CardVariant } from '@genfeedai/contracts';
import type { CreatorContentItem } from '@props/content/creator.props';
import Card from '@ui/card/Card';
import Link from 'next/link';
import ArticleCover from './article-cover';

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
  year: 'numeric',
});

/** A card on the posts page: a post and an article look alike, the label tells them apart. */
export default function CreatorContentCard({
  item,
}: {
  item: CreatorContentItem;
}): React.ReactElement {
  return (
    <Link className="group block h-full" href={item.href}>
      <Card isInteractive variant={CardVariant.BORDERED} className="h-full">
        <ArticleCover
          category={item.category}
          className="mb-4 aspect-[16/9]"
          coverImageUrl={item.coverUrl}
          isCompact
          label={item.title}
          seed={item.id}
        />
        <h3 className="mb-2 line-clamp-2 text-lg font-semibold text-foreground transition-colors group-hover:text-primary">
          {item.title}
        </h3>
        {item.summary ? (
          <p className="mb-3 line-clamp-2 text-sm text-foreground/70">
            {item.summary}
          </p>
        ) : null}
        <p className="text-xs text-foreground/50">
          {item.publishedAt ? (
            <time dateTime={item.publishedAt}>
              {dateFormatter.format(new Date(item.publishedAt))}
            </time>
          ) : null}
          <span> · {item.minutes} min read</span>
        </p>
      </Card>
    </Link>
  );
}
