'use client';

import { CardGap, CardPadding } from '@genfeedai/contracts';
import { formatCompactNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import Card from '@ui/card/Card';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Badge } from '@ui/primitives/badge';
import { MetaLine } from '@ui/typography/meta-line';
import { Eye, Heart, MessageSquare, Play } from 'lucide-react';
import Image from 'next/image';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { SignedOutPostTileProps } from '../props/signed-out-examples.props';

/** The frame of media whose size the API does not know. */
const FALLBACK_VIDEO_RATIO = 9 / 16;
const FALLBACK_IMAGE_RATIO = 1;

/** A published post in its media's own shape, so a reel stays tall. */
export default function SignedOutPostTile({
  post,
  rank,
}: SignedOutPostTileProps) {
  const t = useTranslations('common.signedOutStart.examples');
  const format = useFormatter();
  const [measuredRatio, setMeasuredRatio] = useState<number>();
  const { media } = post;
  if (!media) {
    return null;
  }

  const aspectRatio =
    media.width && media.height
      ? media.width / media.height
      : (measuredRatio ??
        (media.isVideo ? FALLBACK_VIDEO_RATIO : FALLBACK_IMAGE_RATIO));

  return (
    <a
      className="block rounded-card"
      href={post.href}
      rel="noopener noreferrer"
      target="_blank"
    >
      <Card
        className="overflow-hidden"
        gap={CardGap.NONE}
        isInteractive
        padding={CardPadding.NONE}
      >
        <div className="relative bg-muted" style={{ aspectRatio }}>
          {media.isVideo ? (
            <VideoPlayer
              config={{
                controls: false,
                muted: true,
                playsInline: true,
                preload: 'metadata',
              }}
              mediaClassName="object-cover"
              mediaProps={{
                'aria-hidden': true,
                onLoadedMetadata: ({ currentTarget }) => {
                  const { videoHeight, videoWidth } = currentTarget;
                  if (videoHeight > 0 && videoWidth > 0) {
                    setMeasuredRatio(videoWidth / videoHeight);
                  }
                },
                tabIndex: -1,
              }}
              // The first frame is often black.
              src={`${media.url}#t=0.1`}
            />
          ) : (
            <Image
              alt=""
              className="object-cover"
              fill
              sizes="(min-width: 1024px) 20vw, 50vw"
              src={media.url}
              unoptimized
            />
          )}
          {rank ? (
            <Badge
              className="absolute left-2 top-2"
              shape="pill"
              size="lg"
              value={`#${rank}`}
              variant="overlay"
            />
          ) : null}
          {media.isVideo ? (
            <Badge
              className="absolute right-2 top-2"
              shape="pill"
              size="lg"
              variant="overlay"
            >
              <Play aria-label={t('video')} className="size-3.5 fill-current" />
            </Badge>
          ) : null}
        </div>
        <div className="space-y-1 p-3">
          <p className="truncate text-sm font-medium">{post.title}</p>
          {rank ? (
            <p className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
              {post.views === null ? null : (
                <span className="flex items-center gap-1">
                  <Eye aria-label={t('views')} className="size-3.5" />
                  {formatCompactNumber(post.views)}
                </span>
              )}
              <span className="flex items-center gap-1">
                <Heart aria-label={t('likes')} className="size-3.5" />
                {formatCompactNumber(post.likes)}
              </span>
              <span className="flex items-center gap-1">
                <MessageSquare
                  aria-label={t('comments')}
                  className="size-3.5"
                />
                {formatCompactNumber(post.comments)}
              </span>
            </p>
          ) : (
            <MetaLine
              as="p"
              items={[
                t(media.isVideo ? 'video' : 'image'),
                post.publishedAt &&
                  format.dateTime(new Date(post.publishedAt), {
                    day: 'numeric',
                    month: 'short',
                    timeZone: 'UTC',
                  }),
              ]}
            />
          )}
        </div>
      </Card>
    </a>
  );
}
