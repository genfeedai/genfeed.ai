'use client';

import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import { MediaTile } from '@ui/posts/platform-preview/PlatformPreviewMedia';
import { Avatar } from '@ui/primitives/avatar';
import { Badge } from '@ui/primitives/badge';
import { Skeleton } from '@ui/primitives/skeleton';
import { useTranslations } from 'next-intl';
import { buildTargetPreview } from '@/components/previews/preview.helpers';
import type { CalendarEventPreviewProps } from '@/features/posts/props/calendar-event-preview.props';
import { formatInstant } from '@/features/posts/release/format-instant';
import {
  useReleaseTargetPost,
  useReleaseWithPostMedia,
} from '@/features/posts/release/use-release-target-post';
import {
  badgeVariantForTone,
  releaseScheduledInstant,
  releaseStatusBadge,
  releaseTargets,
} from '@/features/posts/shared/release-status.helpers';

/**
 * What a calendar slot is about to put on the channel: the first slide, the
 * caption and the account. A release row carries media references and no
 * URLs, so the post behind its first target is read when the preview opens.
 */
export default function CalendarEventPreview({
  release,
}: CalendarEventPreviewProps): React.JSX.Element {
  const translate = useTranslations('pages.publishing.calendar');
  const releaseTranslate = useTranslations('pages.publishing.release');
  const target = releaseTargets(release)[0];
  const post = useReleaseTargetPost(target?.id);
  const previewRelease = useReleaseWithPostMedia(release, post);
  const preview = target
    ? buildTargetPreview({
        credential: target.credential ??
          post?.credential ?? { platform: target.platform },
        release: previewRelease,
        target,
      })
    : null;
  const media = preview?.media ?? [];
  const firstMedia = media[0];
  const isWaitingForMedia =
    !post && (release.media ?? []).length > 0 && !firstMedia?.url;
  const caption =
    stripHtmlToPlainText(release.baseContent) ||
    stripHtmlToPlainText(post?.description) ||
    '';
  const badge = releaseStatusBadge(release);
  const scheduledAt = releaseScheduledInstant(release);

  return (
    <div className="flex flex-col" data-testid="calendar-event-preview-body">
      {isWaitingForMedia ? (
        <Skeleton className="aspect-square w-full rounded-none" />
      ) : firstMedia ? (
        <MediaTile
          className="aspect-square w-full rounded-none"
          index={0}
          item={firstMedia}
        />
      ) : null}
      <div className="flex flex-col gap-2 p-3">
        {preview?.author ? (
          <div className="flex items-center gap-2">
            <Avatar
              name={preview.author.name}
              referrerPolicy="no-referrer"
              size="xs"
              src={preview.author.avatarUrl}
            />
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-xs font-medium">
                {preview.author.name}
              </p>
              <p className="truncate text-2xs text-muted-foreground">
                {preview.author.handle}
              </p>
            </div>
            <Badge variant={badgeVariantForTone(badge.tone)}>
              {badge.label}
            </Badge>
          </div>
        ) : null}
        <p className="line-clamp-4 whitespace-pre-wrap break-words text-xs leading-5">
          {caption || (
            <span className="text-muted-foreground">
              {releaseTranslate('preview.emptyCaption')}
            </span>
          )}
        </p>
        {scheduledAt || media.length > 1 ? (
          <p className="flex items-center gap-2 text-2xs text-muted-foreground">
            {scheduledAt ? (
              <time dateTime={scheduledAt}>{formatInstant(scheduledAt)}</time>
            ) : null}
            {media.length > 1 ? (
              <span>{translate('previewSlides', { count: media.length })}</span>
            ) : null}
          </p>
        ) : null}
      </div>
    </div>
  );
}
