'use client';

import { CardGap, CardPadding } from '@genfeedai/contracts';
import {
  tiktokProfileValueSchema,
  tiktokPublicVideosValueSchema,
  tiktokStatisticsValueSchema,
} from '@genfeedai/contracts/api-types/contracts/tiktok-authorized-signals.contract';
import type { SocialWarmupCheckItemProps } from '@props/social/social-warmup-program.props';
import Card from '@ui/card/Card';
import { useLocale, useTranslations } from 'next-intl';
import { z } from 'zod';

const evidenceSchemas = {
  'profile-completeness-signal': z.object({ value: tiktokProfileValueSchema }),
  'profile-statistics-snapshot': z.object({
    value: tiktokStatisticsValueSchema,
  }),
  'public-videos-snapshot': z.object({ value: tiktokPublicVideosValueSchema }),
};

/** What TikTok returned for a check: the profile, its counts or its videos. */
export default function TikTokWarmupEvidence({
  check,
}: Pick<SocialWarmupCheckItemProps, 'check'>) {
  const translate = useTranslations('pages.socialWarmup.tiktokEvidence');
  const locale = useLocale();

  if (check.state !== 'complete' && check.state !== 'stale') {
    return null;
  }

  const unavailable = translate('unavailable');
  const count = (value: number | undefined) =>
    value === undefined ? unavailable : value.toLocaleString(locale);
  const metrics = (entries: Array<[label: string, value: string]>) => (
    <dl className="grid grid-cols-2 gap-3">
      {entries.map(([label, value]) => (
        <div key={label}>
          <dt>{translate(label)}</dt>
          <dd className="break-words font-medium text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );

  if (check.completionKey === 'profile-completeness-signal') {
    const evidence = evidenceSchemas[check.completionKey].safeParse(
      check.signal?.evidence,
    );
    if (!evidence.success) {
      return null;
    }
    const profile = evidence.data.value;
    return metrics([
      ['displayName', profile.displayName ?? unavailable],
      ['username', profile.username ? `@${profile.username}` : unavailable],
      ['bio', profile.bioDescription ?? unavailable],
      [
        'verified',
        profile.isVerified === undefined
          ? unavailable
          : translate(profile.isVerified ? 'yes' : 'no'),
      ],
    ]);
  }

  if (check.completionKey === 'profile-statistics-snapshot') {
    const evidence = evidenceSchemas[check.completionKey].safeParse(
      check.signal?.evidence,
    );
    if (!evidence.success) {
      return null;
    }
    const statistics = evidence.data.value;
    return metrics([
      ['followers', count(statistics.followerCount)],
      ['following', count(statistics.followingCount)],
      ['likes', count(statistics.likesCount)],
      ['videos', count(statistics.videoCount)],
    ]);
  }

  if (check.completionKey !== 'public-videos-snapshot') {
    return null;
  }

  const evidence = evidenceSchemas[check.completionKey].safeParse(
    check.signal?.evidence,
  );
  if (!evidence.success) {
    return null;
  }
  const { videos } = evidence.data.value;
  if (videos.length === 0) {
    return <p>{translate('noPublicVideos')}</p>;
  }

  return videos.map((video) => {
    const title =
      video.title ||
      video.videoDescription ||
      translate('video', { id: video.id });
    return (
      <Card
        aria-label={title}
        as="section"
        gap={CardGap.SM}
        key={video.id}
        padding={CardPadding.SM}
      >
        <h5 className="break-words font-medium text-foreground">
          {video.shareUrl ? (
            <a
              className="hover:underline"
              href={video.shareUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              {title}
            </a>
          ) : (
            title
          )}
        </h5>
        {metrics([
          ['views', count(video.viewCount)],
          ['likes', count(video.likeCount)],
          ['comments', count(video.commentCount)],
          ['shares', count(video.shareCount)],
        ])}
      </Card>
    );
  });
}
