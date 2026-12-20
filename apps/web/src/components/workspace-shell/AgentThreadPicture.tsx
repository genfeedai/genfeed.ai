import { Avatar } from '@ui/primitives/avatar';
import { AudioLines, MessageSquare } from 'lucide-react';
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
 * A thread's picture: the latest thing it made. A video shows its first frame;
 * sound and a thread that made nothing yet show an icon.
 */
export default function AgentThreadPicture({
  thread,
}: AgentThreadPictureProps) {
  const asset = collectThreadAssets(thread, [])[0];
  const Glyph = asset?.kind === 'audio' ? AudioLines : MessageSquare;
  return (
    <Avatar
      data-testid="agent-thread-picture"
      fallback={<Glyph aria-hidden="true" className="size-4" />}
      shape="square"
      size="md"
      src={asset?.kind === 'image' ? asset.url : null}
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
