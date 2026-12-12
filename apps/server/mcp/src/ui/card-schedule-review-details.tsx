import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { ScheduleReviewDetailsProps } from '@mcp/shared/interfaces/mcp-preview.interface';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';

/**
 * When a post goes out, in the timezone it was planned in and named, so the
 * person approves the time the post really has (#13003).
 */
export function reviewTime(scheduledAt: string, timezone: string): string {
  const date = new Date(scheduledAt);
  if (!scheduledAt || Number.isNaN(date.getTime())) return '';
  const options: Intl.DateTimeFormatOptions = {
    dateStyle: 'medium',
    timeStyle: 'short',
  };
  try {
    const planned = date.toLocaleString(undefined, {
      ...options,
      ...(timezone ? { timeZone: timezone } : {}),
    });
    return timezone ? `${planned} (${timezone})` : planned;
  } catch {
    // An unknown timezone name: the time as this device reads it.
    return date.toLocaleString(undefined, options);
  }
}

/** A post's time, channels, settings and policy holds on a review card. */
export function ScheduleReviewDetails({
  review,
  isActionPending,
  isLeftOut,
  isResolved,
  onToggleLeaveOut,
}: ScheduleReviewDetailsProps) {
  const time = reviewTime(review.scheduledAt, review.timezone);
  return (
    <div className="flex flex-col gap-1.5" data-testid="schedule-review">
      {isLeftOut ? (
        <Text as="p" size="sm" color="muted">
          Left out: this post is not scheduled when you approve.
        </Text>
      ) : null}
      {time ? (
        <Text as="p" size="sm">
          Goes out {time}
        </Text>
      ) : null}
      {review.channels.length ? (
        <ul className="flex flex-col gap-1" aria-label="Channels">
          {review.channels.map((channel) => {
            const channelTime = reviewTime(
              channel.scheduledAt,
              channel.timezone,
            );
            return (
              <li
                key={`${channel.label}:${channel.scheduledAt}:${channel.text}`}
                className="flex flex-col gap-0.5"
              >
                <Text as="p" size="sm">
                  {channel.label}
                  {channelTime && channelTime !== time
                    ? `, goes out ${channelTime}`
                    : ''}
                </Text>
                {channel.text ? (
                  <Text
                    as="p"
                    size="xs"
                    color="muted"
                    className="whitespace-pre-wrap break-words"
                  >
                    {channel.text}
                  </Text>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {review.settings.length ? (
        <Text as="p" size="xs" color="muted">
          {review.settings.join(' · ')}
        </Text>
      ) : null}
      {review.holds.length ? (
        <ul className="flex flex-col gap-1">
          {review.holds.map((hold) => (
            <li key={hold} className="flex items-start gap-2 text-sm">
              <Badge
                aria-hidden="true"
                isDot
                variant="warning"
                className="mt-1.5"
              />
              <span className="min-w-0 break-words">{hold}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {review.canLeaveOut && !isResolved && onToggleLeaveOut ? (
        <div>
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            withWrapper={false}
            isDisabled={isActionPending}
            onClick={() => onToggleLeaveOut(review.approvalId, review.index)}
          >
            {isLeftOut ? 'Include' : 'Leave out'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
