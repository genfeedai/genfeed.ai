import { Avatar } from '@ui/primitives/avatar';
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
 * A thread's picture: the latest thing it made. A video shows its first frame,
 * sound an icon, and a thread that made nothing yet the initials of its title.
 * The title is written beside it, so it stays out of the accessibility tree.
 */
export default function AgentThreadPicture({
  thread,
  title,
}: AgentThreadPictureProps) {
  const asset = collectThreadAssets(thread, [])[0];
  return (
    <Avatar
      aria-hidden="true"
      data-testid="agent-thread-picture"
      fallback={
        asset?.kind === 'audio' ? <AudioLines className="size-4" /> : undefined
      }
      name={title}
      shape="square"
      size="md"
      src={
        asset?.kind === 'image'
          ? (thread.lastGeneratedAssetThumbnailUrl ?? asset.url)
          : null
      }
    >
      {asset?.kind === 'video' ? (
        <span
          aria-hidden="true"
          className="absolute inset-0 block overflow-hidden"
        >
          <LazyVideoPlayer
            config={STILL_VIDEO_CONFIG}
            mediaClassName="object-cover"
            mediaProps={{ tabIndex: -1 }}
            src={`${asset.url.split('#')[0]}#t=0.001`}
          />
        </span>
      ) : null}
    </Avatar>
  );
}
