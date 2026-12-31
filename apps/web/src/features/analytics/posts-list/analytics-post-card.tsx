'use client';

import {
  CardGap,
  CardPadding,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import MetricItem from '@ui/display/metric-item/MetricItem';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Badge } from '@ui/primitives/badge';

import { Text } from '@ui/typography/text';
import { Play } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { memo } from 'react';
import type { AnalyticsPostCardProps } from '@/features/analytics/props/analytics-posts-grid.props';
import { resolveCapturedAudience } from '@/features/posts/list/captured-post.helpers';

const VIDEO_CONFIG = {
  controls: false,
  loop: true,
  muted: true,
  playsInline: true,
  preload: 'metadata',
} as const;

function AnalyticsPostMedia({ item }: Pick<AnalyticsPostCardProps, 'item'>) {
  const imageUrl =
    item.thumbnailUrl || (item.isVideo ? undefined : item.ingredientUrl);

  if (imageUrl) {
    return (
      <Image
        alt=""
        className="object-cover"
        fill
        sizes="(max-width: 768px) 100vw, (max-width: 1280px) 50vw, 25vw"
        src={imageUrl}
        unoptimized
      />
    );
  }

  if (item.isVideo && item.ingredientUrl) {
    return (
      <VideoPlayer
        ariaLabel={item.label}
        config={VIDEO_CONFIG}
        mediaClassName="object-cover"
        src={item.ingredientUrl}
      />
    );
  }

  return null;
}

function AnalyticsPostCard({
  item,
  hasAudience,
  onSelectPost,
}: AnalyticsPostCardProps) {
  const locale = useLocale();
  const translate = useTranslations('pages.analytics.postCard');
  const reporting = useTranslations('pages.analytics.reporting');
  const translateTrack = useTranslations('pages.analytics.trackPost');
  const { href } = useOrgUrl();
  const translateSource = useTranslations('pages.analytics.sourceFilter');
  const translateAudience = useTranslations('pages.posts.list.captured');
  const audience = hasAudience
    ? resolveCapturedAudience(item.visibility)
    : null;
  const hasMedia = Boolean(item.thumbnailUrl || item.ingredientUrl);

  return (
    <Card
      padding={CardPadding.NONE}
      gap={CardGap.NONE}
      className="group h-full w-full overflow-hidden"
      data-testid="analytics-post-card"
      onClick={() => onSelectPost(item.postId)}
    >
      {hasMedia ? (
        <div className="relative aspect-video w-full overflow-hidden bg-muted">
          <AnalyticsPostMedia item={item} />

          <Badge
            className="absolute left-2 top-2"
            shape="pill"
            size="lg"
            value={`#${item.rank}`}
            variant="overlay"
          />

          <span className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-background/80 p-1.5 backdrop-blur">
            {item.isVideo ? (
              <Play aria-hidden="true" className="size-3.5 text-foreground" />
            ) : null}
            {getPlatformIcon(item.platform, 'size-3.5')}
          </span>
        </div>
      ) : null}

      <div className="flex flex-1 flex-col gap-2 p-3">
        {!hasMedia && (
          <div data-testid="analytics-post-media-fallback">
            <Badge variant="secondary">#{item.rank}</Badge>
          </div>
        )}
        <div className="min-w-0 text-left">
          <h3 className="line-clamp-2 text-sm font-semibold leading-snug">
            <Link
              className="hover:underline"
              href={href(
                `${getPublishingPostHref(item.postId)}${item.performanceQuery ? `?${item.performanceQuery}` : ''}`,
              )}
              onClick={(event) => event.stopPropagation()}
            >
              {item.label}
            </Link>
          </h3>
          {item.content && item.content !== item.label && (
            <p className="mt-1 line-clamp-4 break-words text-sm text-muted-foreground">
              {item.content}
            </p>
          )}
          <p className="mt-1 flex items-center gap-2 truncate text-xs text-foreground/60">
            <ConnectedAccountAvatar
              isDecorative
              account={{
                platform: item.platform,
                avatarUrl: item.avatarUrl,
                name: item.brandName,
              }}
              size="sm"
            />
            <span>{formatPlatformLabel(item.platform) ?? item.platform}</span>
            {item.brandName}
          </p>
        </div>

        {item.source === 'extension' ? (
          <div>
            <Badge variant="secondary">{translateTrack('badge')}</Badge>
          </div>
        ) : null}
        {item.metricsStatus === 'pending' ||
        (item.metricsStatus === 'unavailable' &&
          item.measurementBasis !== 'period-gain') ? (
          <p className="text-sm text-muted-foreground">
            {translateTrack(
              item.metricsStatus === 'pending'
                ? 'pendingMetrics'
                : 'unavailableMetrics',
            )}
          </p>
        ) : (
          <div className="mt-auto border-t border-border pt-2">
            <div className="flex flex-wrap justify-between gap-2">
              <MetricItem
                label={translate('views')}
                value={
                  item.totalViews == null
                    ? '—'
                    : formatCompactNumber(item.totalViews)
                }
              />
              <MetricItem
                label={translate('engagement')}
                value={formatCompactNumber(item.totalEngagement)}
              />
              <MetricItem
                label={translate('engagementRate')}
                value={
                  areDerivedMetricsPermitted(item.platform)
                    ? `${item.engagementRate.toFixed(2)}%`
                    : '—'
                }
              />
            </div>
          </div>
        )}

        {item.measurementBasis === 'period-gain' &&
        (item.measuredAt || item.totalImpressions != null) ? (
          <p className="text-xs text-muted-foreground">
            {item.totalImpressions != null
              ? ` ${reporting('impressions', { count: formatCompactNumber(item.totalImpressions) })}`
              : ''}
            {item.measuredAt
              ? ` ${reporting('lastObservation', { date: new Date(item.measuredAt).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) })}`
              : ''}
          </p>
        ) : null}

        {audience ? (
          <div className="flex items-center gap-2 text-left">
            <Text variant="eyebrow">{translateSource('audience')}</Text>
            <Badge
              variant={audience === 'unavailable' ? 'outline' : 'secondary'}
            >
              {translateAudience(`audience.${audience}`)}
            </Badge>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

export default memo(AnalyticsPostCard);
