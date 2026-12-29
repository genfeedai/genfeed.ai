'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  isStreamerChannel,
  SocialSourcePlatform,
  STREAMER_CHANNELS,
} from '@genfeedai/contracts';
import type {
  ISocialSource,
  ISourcePost,
} from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import { SocialSourcesService } from '@services/social/social-sources.service';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  blenderBrief,
  quoteOptions,
  rankUploads,
  type StreamerVideo,
} from './streamer-watch';

function Review({
  video,
  posts,
}: {
  video: StreamerVideo;
  posts: ISourcePost[];
}) {
  const t = useTranslations('pages.discoveryTrends.desk.streamers');
  const [start, setStart] = useState('0');
  const [end, setEnd] = useState('');
  const [quote, setQuote] = useState('');
  const { suggestion, search } = quoteOptions(video, posts, Date.now());
  const brief =
    start && end
      ? blenderBrief(video, quote, Number(start), Number(end))
      : null;
  return (
    <Card padding={CardPadding.SM}>
      <a
        href={video.url}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium underline"
      >
        {video.title}
      </a>
      <div className="flex gap-2">
        <Input
          label={t('start')}
          type="number"
          value={start}
          onChange={(event) => setStart(event.target.value)}
        />
        <Input
          label={t('end')}
          type="number"
          value={end}
          onChange={(event) => setEnd(event.target.value)}
        />
      </div>
      {suggestion && (
        <a
          className="text-sm underline"
          href={suggestion.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {suggestion.text}
        </a>
      )}
      <a
        className="text-sm underline"
        href={search}
        target="_blank"
        rel="noopener noreferrer"
      >
        {t('search')}
      </a>
      <Input
        label={t('quote')}
        value={quote}
        onChange={(event) => setQuote(event.target.value)}
      />
      <p className="text-sm text-muted-foreground">{t('local')}</p>
      {brief ? (
        <a
          download={`${video.id}-blender.json`}
          className="font-medium underline"
          href={
            'data:application/json;charset=utf-8,' +
            encodeURIComponent(JSON.stringify(brief, null, 2))
          }
        >
          {t('approve')}
        </a>
      ) : (
        <p className="text-sm">{t('range')}</p>
      )}
    </Card>
  );
}

export function StreamerWatchDialog({
  brandId,
  sources,
  onSourcesChanged,
  close,
}: {
  brandId: string;
  sources: ISocialSource[];
  onSourcesChanged: () => Promise<void>;
  close: () => void;
}) {
  const t = useTranslations('pages.discoveryTrends.desk.streamers');
  const getService = useAuthedService((token: string) =>
    SocialSourcesService.getInstance(token),
  );
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string>();
  const watched = sources.filter(
    (source) => isStreamerChannel(source) && source.isActive,
  );
  const query = useScopedQuery({
    queryKey: [
      'streamer-watch',
      brandId,
      watched.map((source) => [source.id, source.lastSyncedAt]),
    ],
    enabled: watched.length > 0,
    queryFn: async () => {
      const service = await getService();
      const now = Date.now();
      const feeds = await Promise.allSettled(
        watched.map(async (source) => {
          const channel = STREAMER_CHANNELS.find(
            (item) => item.id === source.handle,
          );
          if (!channel) return [];
          const feed = await service.getFollowingFeed({
            brandId,
            sourceId: source.id,
            postsLimit: 25,
          });
          return rankUploads(channel, feed.posts, now);
        }),
      );
      const videos = feeds
        .flatMap((feed) => (feed.status === 'fulfilled' ? feed.value : []))
        .sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0) || b.views - a.views);
      return {
        videos,
        partial: feeds.some((feed) => feed.status === 'rejected'),
      };
    },
  });
  const xFeed = useScopedQuery({
    queryKey: ['streamer-quotes', brandId],
    enabled: !!selected,
    queryFn: async () =>
      (await getService()).getFollowingFeed({
        brandId,
        platform: SocialSourcePlatform.TWITTER,
        postsLimit: 100,
      }),
  });
  async function follow() {
    setBusy(true);
    setFailed(false);
    try {
      const service = await getService();
      for (const channel of STREAMER_CHANNELS) {
        try {
          const existing = sources.find(
            (item) => isStreamerChannel(item) && item.handle === channel.id,
          );
          if (existing?.isActive && existing.lastSyncStatus === 'success')
            continue;
          const source =
            existing ??
            (await service.post({
              handle: channel.id,
              displayName: channel.name,
              platform: SocialSourcePlatform.YOUTUBE,
            }));
          if (existing && !existing.isActive)
            await service.patch(existing.id, { isActive: true });
          await service.syncSource(source.id, { brandId, limit: 25 });
        } catch {
          setFailed(true);
        }
      }
      await onSourcesChanged();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const videos = query.data?.videos ?? [];
  const review = videos.find((video) => video.id === selected);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {STREAMER_CHANNELS.map((channel) => (
              <Badge
                key={channel.id}
                variant={
                  watched.some((source) => source.handle === channel.id)
                    ? 'secondary'
                    : 'outline'
                }
              >
                {channel.name}
              </Badge>
            ))}
          </div>
          {(watched.length < STREAMER_CHANNELS.length ||
            failed ||
            watched.some((item) => item.lastSyncStatus !== 'success')) && (
            <Button label={t('follow')} isLoading={busy} onClick={follow} />
          )}
          {(failed ||
            query.isError ||
            query.data?.partial ||
            watched.some((item) => item.lastSyncStatus === 'failed')) && (
            <InlineMessage tone="error">{t('failed')}</InlineMessage>
          )}
          {query.isLoading && <p>{t('loading')}</p>}
          {watched.length > 0 &&
            !query.isLoading &&
            !query.isError &&
            !videos.length && <p>{t('empty')}</p>}
          <div className="divide-y divide-border">
            {videos.slice(0, 12).map((video) =>
              review?.id === video.id ? (
                <Review
                  key={video.id}
                  video={video}
                  posts={xFeed.data?.posts ?? []}
                />
              ) : (
                <div
                  key={video.id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <a
                      href={video.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="line-clamp-2 text-sm font-medium hover:underline"
                    >
                      {video.title}
                    </a>
                    <MetaLine
                      items={[
                        video.channel.name,
                        t('views', { count: video.views }),
                        video.ratio !== null &&
                          t('median', { ratio: video.ratio.toFixed(1) }),
                      ]}
                    />
                  </div>
                  <Button
                    size={ButtonSize.SM}
                    variant={ButtonVariant.SECONDARY}
                    label={t('review')}
                    onClick={() => setSelected(video.id)}
                  />
                </div>
              ),
            )}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
