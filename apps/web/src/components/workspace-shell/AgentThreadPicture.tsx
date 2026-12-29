import { ComponentSize } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Avatar } from '@ui/primitives/avatar';
import Spinner from '@ui/primitives/spinner';
import { AudioLines } from 'lucide-react';
import type { AgentThreadPictureProps } from '@/components/workspace-shell/props/agent-threads-panel.props';
import AgentThreadMosaic from './AgentThreadMosaic';
import AgentThreadVideoStill from './AgentThreadVideoStill';
import { collectThreadAssets } from './agent-thread-assets.util';

/**
 * A thread's picture: the latest thing it made. A video shows its first frame
 * and its length, several pictures share the frame, and sound is an icon. A
 * thread that wrote words only shows its brand's logo, and one with neither the
 * initials of its title. A spinner covers it while the thread works; a dot
 * marks one that needs the person or failed. Title and status are written
 * beside it, so it stays out of the accessibility tree.
 */
export default function AgentThreadPicture({
  brand,
  isCompact = false,
  status,
  thread,
  title,
}: AgentThreadPictureProps) {
  const generated = thread.generatedAssets;
  const latest = generated?.latest[0];
  const asset = latest ?? collectThreadAssets(thread, [])[0];
  const pictures =
    latest?.kind === 'image'
      ? (generated?.latest.filter(({ kind }) => kind === 'image') ?? [])
      : [];
  const thumbnailUrl = latest
    ? latest.thumbnailUrl
    : thread.lastGeneratedAssetThumbnailUrl;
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
        size={isCompact ? 'sm' : 'xl'}
        src={asset?.kind === 'image' ? (thumbnailUrl ?? asset.url) : brandLogo}
      >
        {asset?.kind === 'video' ? (
          <AgentThreadVideoStill
            durationSeconds={
              isCompact || status === 'running'
                ? undefined
                : latest?.durationSeconds
            }
            url={asset.url}
          />
        ) : null}
        {!isCompact && generated && pictures.length > 1 ? (
          <AgentThreadMosaic assets={pictures} count={generated.count} />
        ) : null}
        {!isCompact && status === 'running' ? (
          <span
            className="absolute inset-0 flex items-center justify-center bg-background/50"
            data-testid="agent-thread-picture-running"
          >
            <Spinner tone="foreground" size={ComponentSize.SM} />
          </span>
        ) : null}
      </Avatar>
      {(!isCompact && status === 'attention') || status === 'failed' ? (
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
