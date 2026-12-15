import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { McpCard } from '@mcp/shared/interfaces/mcp-app.interface';
import type { PreviewBridge } from '@mcp/shared/interfaces/mcp-preview.interface';
import { presentStatus, StatusText } from '@mcp/ui/card-parts';
import { IconAction } from '@mcp/ui/card-summary';
import { mediaUrl, safeUrl, trustedImageUrl } from '@mcp/ui/card-urls';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Button } from '@ui/primitives/button';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@ui/primitives/hover-card';
import { Text } from '@ui/typography/text';
import { ExternalLink } from 'lucide-react';
import Image from 'next/image';
import { useState } from 'react';

/** Opens quickly: the block is small, so the hover is how the post is read. */
const OPEN_DELAY_MS = 120;

function timeOf(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString(undefined, { timeStyle: 'short' });
}

function dateTimeOf(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
}

/**
 * The post's first picture or video the host allows, as a small preview. A link
 * that no longer loads leaves the text alone.
 */
function SlotMedia({
  origins,
  post,
}: {
  origins: readonly string[];
  post: McpCard;
}) {
  const [hasFailed, setHasFailed] = useState(false);
  const media =
    post.media ??
    (post.mediaUrl && post.mediaKind
      ? [{ kind: post.mediaKind, thumbnailUrl: undefined, url: post.mediaUrl }]
      : []);
  const visual = media.find((item) => item.kind !== 'audio');
  const still =
    trustedImageUrl(visual?.thumbnailUrl, origins) ??
    (visual?.kind === 'image'
      ? trustedImageUrl(visual.url, origins)
      : undefined);
  const video =
    visual?.kind === 'video' ? mediaUrl(visual.url, origins) : undefined;
  if (hasFailed || (!still && !video)) return null;
  const className = 'mb-2 max-h-48 w-full rounded-md object-contain';
  return video ? (
    <VideoPlayer
      src={video}
      ariaLabel="Post video"
      mediaProps={{ onError: () => setHasFailed(true), poster: still }}
      config={{
        autoPlay: false,
        controls: true,
        loop: false,
        muted: false,
        playsInline: true,
        preload: 'metadata',
      }}
      className="mb-2 max-w-full"
      mediaClassName="max-h-48 w-full object-contain"
    />
  ) : (
    <Image
      alt="Post media"
      className={className}
      height={0}
      onError={() => setHasFailed(true)}
      src={still as string}
      width={0}
    />
  );
}

/**
 * A post on the calendar is a compact block: who posts it, when, its real
 * status and, once it is live, its public link. Hovering or focusing the block
 * shows the whole post with its media, so a day with several posts stays short.
 */
export function CalendarSlot({
  bridge,
  post,
}: {
  bridge: PreviewBridge;
  post: McpCard;
}) {
  const { origins } = bridge;
  const link = safeUrl(post.url);
  const status = post.status ? presentStatus(post.status).label : '';
  const body = post.description || post.title;
  const time = timeOf(post.date);
  const identity = post.account ?? post.author;
  const avatar = post.platform ? (
    <ConnectedAccountAvatar
      account={{
        ...identity,
        avatarUrl: trustedImageUrl(identity?.avatarUrl, origins),
        platform: post.platform,
      }}
      size="xs"
    />
  ) : null;
  return (
    <>
      <HoverCard closeDelay={80} openDelay={OPEN_DELAY_MS}>
        <HoverCardTrigger asChild>
          <Button
            ariaLabel={[time, status, body].filter(Boolean).join('. ')}
            className="w-full justify-between"
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            {avatar ?? <span />}
            <Text size="xs" color="muted">
              {time}
            </Text>
          </Button>
        </HoverCardTrigger>
        <HoverCardContent
          align="start"
          className="w-80 max-w-[calc(100vw-2rem)]"
          side="bottom"
        >
          <div className="flex items-center justify-between gap-2 pb-2">
            {avatar ?? <span />}
            <Text size="xs" color="muted">
              {dateTimeOf(post.date)}
            </Text>
          </div>
          <SlotMedia origins={origins} post={post} />
          <Text as="p" size="sm" className="whitespace-pre-wrap break-words">
            {body}
          </Text>
        </HoverCardContent>
      </HoverCard>
      {status || link ? (
        <div className="flex min-h-8 items-center justify-between gap-1 pl-1">
          {status ? <StatusText status={post.status} /> : <span />}
          {link ? (
            <IconAction
              bridge={bridge}
              icon={<ExternalLink aria-hidden="true" />}
              label="Open published post"
              url={link}
            />
          ) : null}
        </div>
      ) : null}
    </>
  );
}
