import { PostMediaThumbnail } from '@genfeedai/agent/components/PostMediaThumbnail';
import type { PublishPostCardSummaryProps } from '@genfeedai/agent/components/publish-post-card.types';
import { formatPlatformLabel } from '@genfeedai/contracts';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Calendar } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import { groupChannelsByCaption } from './publish-post-card.helpers';

const TIME_REASON_KEYS = {
  account_times: 'timeReasonAccountTimes',
  default: 'timeReasonDefault',
  learned: 'timeReasonLearned',
} as const;

/** The post as it stands: what goes out, where, and when, with why that time. */
export function PublishPostCardSummary({
  channels,
  media,
  scheduledAt,
  timeSuggestion,
  title,
}: PublishPostCardSummaryProps): ReactElement {
  const translate = useTranslations('agent.publishPostCard');
  const locale = useLocale();
  const scheduledDate = scheduledAt ? new Date(scheduledAt) : undefined;
  const scheduledLabel =
    scheduledDate && !Number.isNaN(scheduledDate.getTime())
      ? scheduledDate.toLocaleString(locale, {
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          month: 'short',
          timeZoneName: 'short',
          weekday: 'short',
        })
      : undefined;

  return (
    <div className="mb-3 space-y-3" data-testid="publish-post-summary">
      <div className="flex min-w-0 items-start gap-3">
        <PostMediaThumbnail label={title} media={media} />
        <ul className="min-w-0 flex-1 space-y-3">
          {groupChannelsByCaption(channels).map((group) => (
            <li className="space-y-1.5" key={group.channels[0].id}>
              <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {group.channels.map((channel) => (
                  <ConnectedAccount
                    account={channel.account}
                    className="max-w-full"
                    key={channel.id}
                    size="xs"
                  />
                ))}
              </div>
              {group.caption ? (
                <p className="whitespace-pre-wrap break-words text-sm text-foreground">
                  {group.caption}
                </p>
              ) : null}
              {group.channels.flatMap((channel) =>
                channel.issues.map((issue) => (
                  <InlineMessage
                    key={`${channel.id}:${issue.code}:${issue.message}`}
                    size="xs"
                    tone={issue.severity}
                  >
                    {issue.message}
                  </InlineMessage>
                )),
              )}
            </li>
          ))}
        </ul>
      </div>
      {scheduledLabel ? (
        <div className="space-y-1">
          <p className="flex items-center gap-2 text-sm text-foreground">
            <Calendar
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            {scheduledLabel}
          </p>
          {timeSuggestion ? (
            <InlineMessage role="none" size="xs" tone="muted">
              {translate(TIME_REASON_KEYS[timeSuggestion.basis], {
                count: timeSuggestion.postCount ?? 0,
                platform:
                  formatPlatformLabel(timeSuggestion.platform) ??
                  timeSuggestion.platform,
              })}
            </InlineMessage>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
