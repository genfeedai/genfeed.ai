'use client';

import { cn } from '@helpers/formatting/cn/cn.util';
import { getPlatformIconComponent } from '@helpers/ui/platform-icon/platform-icon.helper';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { Avatar } from '@ui/primitives/avatar';
import { Badge } from '@ui/primitives/badge';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { Globe, Mail, Share2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type {
  PublishingContentChannelIssue,
  PublishingContentChannelsProps,
} from '@/features/posts/props/publishing-content-entry.props';
import { formatPublishingContentChannel } from './publishing-content-library.helpers';

const MAX_VISIBLE_CHANNELS = 3;

/** The dot on the one channel that needs a look. */
function ChannelMark({
  children,
  className,
  issue,
}: {
  children: ReactNode;
  className: string;
  issue?: PublishingContentChannelIssue;
}) {
  return issue ? (
    <span className="relative inline-flex">
      {children}
      <span
        aria-hidden="true"
        className={cn(
          'absolute -right-0.5 z-10 flex rounded-full ring-2 ring-popover',
          className,
        )}
      >
        <Badge isDot variant={issue.tone} />
      </span>
    </span>
  ) : (
    children
  );
}

/**
 * Target accounts for one Posts library entry: avatars with a platform badge
 * when the accounts are known, otherwise platform icons. A list row stacks
 * them; a board card sets them side by side, small and without a frame.
 */
export default function PublishingContentChannels({
  accounts,
  channels,
  issues,
  size = 'md',
}: PublishingContentChannelsProps) {
  const isSmall = size === 'sm';
  const rowClassName = cn(
    'flex shrink-0 items-center',
    isSmall ? 'gap-1.5' : '-space-x-2',
  );
  const frameClassName = cn(
    'flex shrink-0 items-center justify-center',
    !isSmall && 'size-7 rounded-full border border-border bg-background',
  );
  if (accounts && accounts.length > 0) {
    const avatarSize = isSmall ? 'xs' : 'md';
    return (
      <div className={rowClassName}>
        {accounts.slice(0, MAX_VISIBLE_CHANNELS).map((account) => {
          const issue = issues?.get(account.id);
          return (
            // An avatar already carries its platform in the lower corner.
            <ChannelMark className="-top-0.5" issue={issue} key={account.id}>
              <ConnectedAccountAvatar account={account} size={avatarSize} />
              {issue ? <span className="sr-only">{issue.label}</span> : null}
            </ChannelMark>
          );
        })}
        {accounts.length > MAX_VISIBLE_CHANNELS ? (
          <Avatar
            fallback={`+${accounts.length - MAX_VISIBLE_CHANNELS}`}
            size={avatarSize}
          />
        ) : null}
      </div>
    );
  }

  const uniqueChannels = [...new Set(channels.length ? channels : ['social'])];

  return (
    <div className={rowClassName}>
      {uniqueChannels.slice(0, MAX_VISIBLE_CHANNELS).map((channel) => {
        const Icon =
          getPlatformIconComponent(channel) ??
          (channel === 'email' ? Mail : channel === 'web' ? Globe : Share2);
        const issue = issues?.get(channel);
        const label = issue?.label ?? formatPublishingContentChannel(channel);
        return (
          <SimpleTooltip key={channel} label={label}>
            <span role="img" aria-label={label} className={frameClassName}>
              <ChannelMark className="-bottom-0.5" issue={issue}>
                <Icon className={isSmall ? 'size-3.5' : 'size-4'} />
              </ChannelMark>
            </span>
          </SimpleTooltip>
        );
      })}
      {uniqueChannels.length > MAX_VISIBLE_CHANNELS ? (
        <span className={cn(frameClassName, 'text-xs')}>
          +{uniqueChannels.length - MAX_VISIBLE_CHANNELS}
        </span>
      ) : null}
    </div>
  );
}
