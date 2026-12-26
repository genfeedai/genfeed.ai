import { ButtonVariant } from '@genfeedai/contracts';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Calendar } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { AnnouncementHistoryListProps as Props } from '@/features/admin/props/announcements.props';

const ANNOUNCEMENT_HISTORY_SKELETON_KEYS = [
  'announcement-history-skeleton-1',
  'announcement-history-skeleton-2',
  'announcement-history-skeleton-3',
] as const;

const DISCORD_STATUS_VARIANTS = {
  delivered: 'success',
  failed: 'destructive',
  unknown: 'warning',
} as const;

function formatDate(dateString: string): string {
  return formatShortDate(dateString);
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength)}…`;
}

export default function AnnouncementHistoryList({
  isLoadingHistory,
  announcements,
}: Props) {
  const translate = useTranslations('pages.adminPlatform.announcements');

  return (
    <div className="space-y-3">
      {isLoadingHistory ? (
        ANNOUNCEMENT_HISTORY_SKELETON_KEYS.map((key) => (
          <SkeletonCard key={key} showImage={false} />
        ))
      ) : announcements.length === 0 ? (
        <EmptyState surface="card" title={translate('empty')} />
      ) : (
        announcements.map((announcement) => (
          <div
            key={announcement.id}
            className="shadow-border bg-card p-4 space-y-3"
          >
            {/* Body preview */}
            <p className="text-sm text-foreground leading-relaxed">
              {truncate(announcement.body, 100)}
            </p>

            {/* Meta row */}
            <div className="flex flex-wrap items-center gap-2">
              {announcement.channels.includes('discord') && (
                <Badge
                  variant={
                    DISCORD_STATUS_VARIANTS[
                      announcement.discordStatus ?? 'unknown'
                    ]
                  }
                >
                  {translate(
                    `discordStatus.${announcement.discordStatus ?? 'unknown'}`,
                  )}
                </Badge>
              )}
              {announcement.channels.includes('twitter') && (
                <Badge variant="outline">{translate('channels.twitter')}</Badge>
              )}

              <span className="flex items-center gap-1 text-xs text-foreground/50 ml-auto">
                <Calendar className="size-3.5" />
                {formatDate(announcement.publishedAt ?? announcement.createdAt)}
              </span>
            </div>

            {/* Links row */}
            {(announcement.discordMessageUrl || announcement.tweetUrl) && (
              <div className="flex items-center gap-3 pt-1 border-t border-border">
                {announcement.discordMessageUrl && (
                  <Button asChild variant={ButtonVariant.GHOST}>
                    <a
                      href={announcement.discordMessageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {translate('viewOnDiscord')}
                    </a>
                  </Button>
                )}
                {announcement.tweetUrl && (
                  <Button asChild variant={ButtonVariant.GHOST}>
                    <a
                      href={announcement.tweetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {translate('viewTweet')}
                    </a>
                  </Button>
                )}
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}
