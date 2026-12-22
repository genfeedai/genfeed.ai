import { ComponentSize } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Avatar } from '@ui/primitives/avatar';
import Spinner from '@ui/primitives/spinner';
import { AudioLines } from 'lucide-react';
import dynamic from 'next/dynamic';
import type { AgentThreadPictureProps } from '@/components/workspace-shell/props/agent-threads-panel.props';
import { collectThreadAssets } from './agent-thread-assets.util';

// Thread pictures are on every page, so the player loads with the first video.
const LazyVideoPlayer = dynamic(
  () => import('@ui/display/video-player/VideoPlayer'),
  { ssr: false },
);

const STILL_VIDEO_CONFIG = {
  autoPlay: false,
  controls: false,
  loop: false,
  muted: true,
  playsInline: true,
  preload: 'metadata',
} as const;

/**
 * A thread's picture: the latest thing it made. A video shows its first frame
 * and sound an icon. A thread that wrote words only shows its brand's logo, and
 * one with neither the initials of its title. A spinner covers it while the
 * thread works; a dot marks one that needs the person or failed. Title and
 * status are written beside it, so it stays out of the accessibility tree.
 */
export default function AgentThreadPicture({
  brand,
  status,
  thread,
  title,
}: AgentThreadPictureProps) {
  const asset = collectThreadAssets(thread, [])[0];
  const brandLogo =
    !asset && thread.lastAssistantPreview ? brand?.logoUrl : undefined;

  return (
    <span aria-hidden="true" className="relative block">
      <Avatar
        data-testid="agent-thread-picture"
        fallback={
          asset?.kind === 'audio' ? (
            <AudioLines className="size-5" />
          ) : undefined
        }
        name={title}
        shape="square"
        size="xl"
        src={
          asset?.kind === 'image'
            ? (thread.lastGeneratedAssetThumbnailUrl ?? asset.url)
            : brandLogo
        }
      >
        {asset?.kind === 'video' ? (
          <span className="absolute inset-0 block overflow-hidden">
            <LazyVideoPlayer
              config={STILL_VIDEO_CONFIG}
              mediaClassName="object-cover"
              mediaProps={{ tabIndex: -1 }}
              src={`${asset.url.split('#')[0]}#t=0.001`}
            />
          </span>
        ) : null}
        {status === 'running' ? (
          <span
            className="absolute inset-0 flex items-center justify-center bg-background/50"
            data-testid="agent-thread-picture-running"
          >
            <Spinner className="text-foreground" size={ComponentSize.SM} />
          </span>
        ) : null}
      </Avatar>
      {status === 'attention' || status === 'failed' ? (
        <span
          className={cn(
            'absolute -right-0.5 -top-0.5 size-2.5 rounded-full ring-2 ring-menu',
            status === 'failed' ? 'bg-destructive' : 'bg-warning',
          )}
          data-testid="agent-thread-picture-mark"
        />
      ) : null}
    </span>
  );
}
