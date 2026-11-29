import { CardGap, CardPadding } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Skeleton } from '@ui/primitives/skeleton';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

const BODY_LINE_WIDTHS = ['w-full', 'w-11/12', 'w-4/5', 'w-2/3'] as const;

/**
 * The standalone post page before the record answers: the composer card as it
 * will land (account row, post text, media, action row), so the page does not
 * jump when the post arrives. It carries no copy: a heading that says
 * "Loading" is the one thing the finished page never shows.
 */
export default function PostDetailSkeleton(): ReactElement {
  const translate = useTranslations('pages.posts.detail');

  return (
    <div
      aria-label={translate('loadingLabel')}
      className="flex min-w-0 flex-1 flex-col gap-4"
      data-testid="post-detail-skeleton"
      role="status"
    >
      <Card gap={CardGap.LG} padding={CardPadding.LG}>
        <div className="flex flex-col gap-5">
          <div className="flex items-center gap-3">
            <Skeleton variant="circular" width={40} height={40} />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton variant="text" height={14} className="w-40" />
              <Skeleton variant="text" height={12} className="w-24" />
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {BODY_LINE_WIDTHS.map((width) => (
              <Skeleton
                className={width}
                height={16}
                key={width}
                variant="text"
              />
            ))}
          </div>

          <Skeleton
            className="aspect-video w-full max-w-xl"
            variant="rounded"
          />

          <div className="flex items-center justify-between gap-3">
            <Skeleton variant="text" height={14} className="w-20" />
            <Skeleton variant="rounded" height={36} width={112} />
          </div>
        </div>
      </Card>
    </div>
  );
}
