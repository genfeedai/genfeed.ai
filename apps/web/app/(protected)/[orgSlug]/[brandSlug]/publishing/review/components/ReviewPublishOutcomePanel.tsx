import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import { DefinitionList } from '@genfeedai/ui';
import { useTranslations } from 'next-intl';
import type { ReviewPublishOutcomePanelProps } from '@/features/posts/props/review-publish-outcome-panel.props';
import { ReviewDetailRow, ReviewDetailSection } from './ReviewDetailSection';
import { formatReviewDate } from './review-schedule.helpers';

/** What happened at the network. Nothing was tried yet, nothing is shown. */
export default function ReviewPublishOutcomePanel({
  item,
}: ReviewPublishOutcomePanelProps) {
  const translate = useTranslations('pages.publishing.review.outcome');
  if (!item.postPublishedAt && !item.postLastAttemptAt) return null;

  return (
    <ReviewDetailSection title={translate('title')}>
      <DefinitionList className="text-sm">
        <ReviewDetailRow
          label={translate('published')}
          value={item.postPublishedAt && formatReviewDate(item.postPublishedAt)}
        />
        <ReviewDetailRow
          label={translate('lastAttempt')}
          value={
            item.postLastAttemptAt && formatReviewDate(item.postLastAttemptAt)
          }
        />
        <ReviewDetailRow
          label={translate('retryCount')}
          value={item.postRetryCount || undefined}
        />
        {item.postPublishedAt ? (
          <>
            <ReviewDetailRow
              label={translate('views')}
              value={item.postTotalViews}
            />
            <ReviewDetailRow
              label={translate('likes')}
              value={item.postTotalLikes}
            />
            <ReviewDetailRow
              label={translate('comments')}
              value={item.postTotalComments}
            />
            <ReviewDetailRow
              label={translate('shares')}
              value={item.postTotalShares}
            />
            <ReviewDetailRow
              label={translate('engagement')}
              value={
                item.postAvgEngagementRate === undefined ||
                !areDerivedMetricsPermitted(item.postPlatform ?? item.platform)
                  ? undefined
                  : `${item.postAvgEngagementRate.toFixed(1)}%`
              }
            />
          </>
        ) : null}
      </DefinitionList>
      {item.postUrl ? (
        <a
          className="inline-flex text-sm text-primary underline-offset-2 hover:underline"
          href={item.postUrl}
          rel="noreferrer"
          target="_blank"
        >
          {translate('openPublished')}
        </a>
      ) : null}
    </ReviewDetailSection>
  );
}
