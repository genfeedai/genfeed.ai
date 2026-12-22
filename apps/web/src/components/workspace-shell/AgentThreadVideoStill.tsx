import { formatDuration } from '@genfeedai/helpers/video-duration.helper';
import { useIntersectionObserver } from '@genfeedai/hooks/ui/use-intersection-observer/use-intersection-observer';
import { Play } from 'lucide-react';
import dynamic from 'next/dynamic';
import type { AgentThreadVideoStillProps } from '@/components/workspace-shell/props/agent-threads-panel.props';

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
 * The first frame of a video and its length. Videos have no stored picture, so
 * the file itself is opened, and only once its row nears the view.
 */
export default function AgentThreadVideoStill({
  durationSeconds,
  url,
}: AgentThreadVideoStillProps) {
  const { isIntersecting, ref } = useIntersectionObserver<HTMLSpanElement>({
    rootMargin: '100px',
    triggerOnce: true,
  });

  return (
    <span
      className="absolute inset-0 block overflow-hidden bg-border"
      ref={ref}
    >
      {isIntersecting ? (
        <LazyVideoPlayer
          config={STILL_VIDEO_CONFIG}
          mediaClassName="object-cover"
          mediaProps={{ tabIndex: -1 }}
          src={`${url.split('#')[0]}#t=0.001`}
        />
      ) : null}
      {durationSeconds ? (
        <span
          className={
            'absolute bottom-1 left-1 inline-flex items-center gap-0.5 rounded bg-black/60 px-1 text-2xs font-semibold tabular-nums text-white' /* design-system-allow-content-color -- sits on media */
          }
          data-testid="agent-thread-picture-length"
        >
          <Play className="size-2 fill-current" />
          {formatDuration(durationSeconds)}
        </span>
      ) : null}
    </span>
  );
}
