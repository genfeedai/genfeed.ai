import { Avatar } from '@ui/primitives/avatar';
import { useTranslations } from 'next-intl';
import type { ReviewHistoryPanelProps } from '@/features/posts/props/review-history-panel.props';
import { ReviewDetailSection } from './ReviewDetailSection';
import { formatReviewDate } from './review-schedule.helpers';

const LEADING_AT_SIGN_PATTERN = /^@/;

export default function ReviewHistoryPanel({
  reviewEvents,
}: ReviewHistoryPanelProps) {
  const translate = useTranslations('pages.publishing.review');
  return (
    <ReviewDetailSection title={translate('history.title')}>
      {reviewEvents.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {translate('history.empty')}
        </p>
      ) : null}
      <div className="space-y-4">
        {reviewEvents.map((event) => (
          <div
            key={`${event.reviewedAt}-${event.decision}-${event.feedback ?? 'no-feedback'}`}
            className="space-y-2"
          >
            <div className="flex items-start justify-between gap-4">
              <p className="text-sm font-medium capitalize text-foreground">
                {translate(`history.decisions.${event.decision}`)}
              </p>
              <p className="text-xs text-muted-foreground">
                {formatReviewDate(event.reviewedAt)}
              </p>
            </div>
            {event.feedback ? (
              <p className="whitespace-pre-wrap text-sm leading-6 text-foreground/80">
                {event.feedback}
              </p>
            ) : null}
            <div className="flex items-center gap-2">
              <Avatar
                alt={
                  event.reviewer
                    ? translate('history.avatarAlt', {
                        name: event.reviewer.displayName,
                      })
                    : undefined
                }
                name={event.reviewer?.displayName}
                size="md"
                src={event.reviewer?.avatar}
              />
              {event.reviewer ? (
                <p className="min-w-0 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground/80">
                    {event.reviewer.displayName}
                  </span>
                  {event.reviewer.handle ? (
                    <span className="ml-1">
                      @
                      {event.reviewer.handle.replace(
                        LEADING_AT_SIGN_PATTERN,
                        '',
                      )}
                    </span>
                  ) : null}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {translate('history.unavailable')}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    </ReviewDetailSection>
  );
}
