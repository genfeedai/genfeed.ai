import { Avatar } from '@ui/primitives/avatar';
import { AudioLines, MessageSquare } from 'lucide-react';
import type { AgentThreadPictureProps } from '@/components/workspace-shell/props/agent-threads-panel.props';
import { collectThreadAssets } from './agent-thread-assets.util';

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
        <video
          aria-hidden="true"
          className="absolute inset-0 size-full object-cover"
          muted
          playsInline
          preload="metadata"
          src={asset.url}
          tabIndex={-1}
        />
      ) : null}
    </Avatar>
  );
}
