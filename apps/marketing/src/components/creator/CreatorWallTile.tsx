import { brandAvatarSrc } from '@data/brand-avatar';
import {
  postMediaRenditionPath,
  postMediaSrcSet,
  postMediaVideoPath,
} from '@data/post-media-rendition';
import { creatorPostPath } from '@genfeedai/contracts/constants';
import {
  getPostMedia,
  postPlatformLabel,
  postTitle,
  toPlainPostText,
} from '@genfeedai/helpers/content/public-post.helper';
import { getMediaMasonrySpan } from '@genfeedai/hooks/ui/use-masonry-grid/masonry-windowing.util';
import type { CreatorWallTileProps } from '@props/content/creator.props';
import { Badge } from '@ui/primitives/badge';
import { focusRingClassName } from '@ui/primitives/focus-ring';
import { Layers, Play } from 'lucide-react';
import Link from 'next/link';
import type { CreatorNetworkLink } from './CreatorNetworkList';
import CreatorNetworkStack from './CreatorNetworkStack';
import CreatorPostMetrics from './CreatorPostMetrics';
import {
  CreatorTileSound,
  CreatorTileVideo,
  CreatorTileVideoHover,
} from './CreatorTileVideo';
import {
  CAPTION_CLASS,
  MARK_CLASS,
  MEDIA_TILE_CLASS,
  NATURAL_PICTURE_CLASS,
  PICTURE_CLASS,
  TILE_CLASS,
} from './creator-tile.styles';

const postShortDateFormatter = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

const postDateFormatter = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
  year: 'numeric',
});

/**
 * Every network the post went out on, each with its own post link: the lead
 * post's network, then the others of its group (the API sends them as
 * `crossPosts` on the lead post). Genfeed's own copy is only named when it is
 * the sole one.
 */
export function postNetworks(
  post: CreatorWallTileProps['post'],
): CreatorNetworkLink[] {
  const all: CreatorNetworkLink[] = [
    { platform: String(post.platform ?? '').toLowerCase(), url: post.postUrl },
    ...(post.crossPosts ?? []).map((c) => ({
      platform: String(c.platform).toLowerCase(),
      url: c.url,
    })),
  ].filter((n) => n.platform);
  const unique = all.filter(
    (n, i) => all.findIndex((o) => o.platform === n.platform) === i,
  );
  const named = unique.filter((n) => n.platform !== 'genfeed');
  return named.length > 0 ? named : unique;
}

/**
 * One post group on the wall: its first picture or frame, the account's
 * picture with the logo of each network it went out on at the top left, and a
 * caption on hover. A post with no media (a tweet, a thread) is a text tile.
 * Metrics are the group's combined totals.
 *
 * The picture keeps the media's own frame, so a 9:16 clip is tall and a
 * landscape one is wide: the tile belongs in a masonry that packs mixed
 * heights. `isCropped` fits it to a fixed-height picture instead, for a wall
 * that lines tiles up in rows.
 */
export default function CreatorWallTile({
  brand,
  handle,
  isCropped = false,
  isMetricsHidden = false,
  post,
}: CreatorWallTileProps): React.ReactElement {
  const text = toPlainPostText(post.description);
  const title = postTitle(post.label, text);
  const networks = postNetworks(post);
  const platformLabels = networks
    .map((network) => postPlatformLabel(network.platform))
    .filter(Boolean)
    .join(', ');
  const publishedAt = post.publishedAt ?? post.createdAt;
  const media = getPostMedia(post.ingredients);
  const lead = media[0];
  const label = `${platformLabels ? `${platformLabels}: ` : ''}${title}`;
  const ringNetworks =
    networks.length > 0 ? networks : [{ platform: 'genfeed' }];
  const metrics = isMetricsHidden ? null : <CreatorPostMetrics post={post} />;
  const ring = (surface: 'media' | 'card') => (
    <CreatorNetworkStack
      avatarUrl={brandAvatarSrc(brand)}
      handle={handle}
      networks={ringNetworks}
      surface={surface}
    />
  );

  if (!lead) {
    return (
      <div
        className={`${TILE_CLASS} flex flex-col justify-between border border-border p-3 sm:p-4 transition-colors hover:border-border-strong`}
      >
        <Link
          aria-label={label}
          className={`absolute inset-0 z-[1] rounded-lg ${focusRingClassName}`}
          href={creatorPostPath(handle, post.id)}
        />
        {/* Networks at the top left, the words and the numbers below, as on a picture card. */}
        <span className="relative z-10 flex shrink-0 items-center justify-between gap-2">
          {ring('card')}
          {publishedAt ? (
            <time
              className="shrink-0 text-xs text-foreground/50"
              dateTime={publishedAt}
            >
              <span className="sm:hidden">
                {postShortDateFormatter.format(new Date(publishedAt))}
              </span>
              <span className="hidden sm:inline">
                {postDateFormatter.format(new Date(publishedAt))}
              </span>
            </time>
          ) : null}
        </span>
        <p className="min-h-0 overflow-hidden line-clamp-6 pt-3 text-sm leading-6 text-foreground">
          {text || title}
        </p>
        <span className="flex shrink-0 flex-col gap-0.5 pt-3 text-xs text-foreground/50">
          <span className="truncate">@{handle}</span>
          {metrics}
        </span>
      </div>
    );
  }

  const Frame =
    lead.kind === 'video' && !isCropped ? CreatorTileVideoHover : 'div';
  const pictureClass = isCropped ? PICTURE_CLASS : NATURAL_PICTURE_CLASS;
  const fitClass = isCropped ? 'size-full object-cover' : 'block h-auto w-full';
  const aspectRatio =
    lead.width && lead.height ? lead.width / lead.height : undefined;

  return (
    <Frame className={`${MEDIA_TILE_CLASS} group relative`}>
      <Link
        aria-label={label}
        className={`absolute inset-0 z-[1] rounded-lg ${focusRingClassName}`}
        href={creatorPostPath(handle, post.id)}
      />
      <span
        className={pictureClass}
        data-masonry-span={
          isCropped
            ? undefined
            : getMediaMasonrySpan(lead.kind === 'video', aspectRatio)
        }
      >
        {lead.kind === 'video' ? (
          isCropped ? (
            <video
              className="size-full object-cover"
              muted
              playsInline
              preload="metadata"
              src={`${postMediaVideoPath(handle, post.id, lead.id)}#t=0.1`}
            />
          ) : (
            <CreatorTileVideo
              height={lead.height}
              src={`${postMediaVideoPath(handle, post.id, lead.id)}#t=0.1`}
              width={lead.width}
            />
          )
        ) : (
          // biome-ignore lint/performance/noImgElement: next/image is off site-wide (no per-image billing); the rendition route resizes instead.
          <img
            alt={title}
            className={`${fitClass} transition-transform duration-500 group-hover:scale-105`}
            height={isCropped ? undefined : lead.height}
            loading="lazy"
            sizes="(min-width: 640px) 33vw, 100vw"
            src={postMediaRenditionPath(handle, post.id, lead.id, 640)}
            srcSet={postMediaSrcSet(handle, post.id, lead.id)}
            style={isCropped ? undefined : { aspectRatio }}
            width={isCropped ? undefined : lead.width}
          />
        )}
        <span className="absolute right-2 top-2 flex gap-1.5">
          {media.length > 1 ? (
            <Badge
              icon={<Layers aria-hidden="true" className="size-3.5" />}
              isSolid
              shape="pill"
              value={media.length}
              variant="secondary"
            />
          ) : null}
          {lead.kind === 'video' ? (
            <span
              className={`inline-flex size-6 items-center justify-center rounded-full ${MARK_CLASS}`}
            >
              <Play aria-hidden="true" className="size-3.5 fill-current" />
            </span>
          ) : null}
        </span>
        {/* A mouse reads the caption on hover, over the picture. */}
        <span
          className={`pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-1 p-3 pt-10 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:hidden ${CAPTION_CLASS}`}
        >
          <span className="line-clamp-2 text-sm font-semibold leading-snug">
            {title}
          </span>
          {metrics ? (
            <span className="text-xs opacity-80">{metrics}</span>
          ) : null}
        </span>
        {/* The same pictures and logos as a text tile, top left, so the bottom stays for the words and numbers. */}
        <span className="absolute left-2 top-2 z-10">{ring('media')}</span>
        {lead.kind === 'video' && !isCropped ? <CreatorTileSound /> : null}
      </span>
      {/* On a phone the handle sits under the picture. */}
      <span className="block truncate px-0.5 pt-1.5 text-xs text-foreground/60 sm:hidden">
        @{handle}
      </span>
      {/* A touch screen has no hover, so the caption sits under the picture and the picture stays clear. */}
      <span className="hidden flex-col gap-0.5 px-0.5 pt-1 [@media(hover:none)]:flex">
        <span className="line-clamp-1 text-xs font-medium text-foreground">
          {title}
        </span>
        {metrics ? (
          <span className="text-xs text-foreground/60">{metrics}</span>
        ) : null}
      </span>
    </Frame>
  );
}
