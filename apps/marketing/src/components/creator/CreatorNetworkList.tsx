import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { ArrowUpRight } from 'lucide-react';

export interface CreatorNetworkLink {
  platform: string;
  /** The post on that network; absent for Genfeed's own copy. */
  url?: string;
}

interface CreatorNetworkListProps {
  avatarUrl?: string;
  handle: string;
  networks: readonly CreatorNetworkLink[];
  /** The text of the round trigger, e.g. "+3". */
  triggerLabel: string;
}

/**
 * Every network a post went out on, with a link to its post there. Opened by
 * the "+N" on a card and on the post page, so the full list is one tap away
 * wherever the stack is cut short.
 */
export default function CreatorNetworkList({
  handle,
  networks,
  triggerLabel,
}: CreatorNetworkListProps): React.ReactElement {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          ariaLabel={`All ${networks.length} posts of @${handle}`}
          className="-ml-1.5 inline-flex size-8 items-center justify-center rounded-full border border-border bg-card p-0 text-xs font-semibold text-foreground tabular-nums transition-colors hover:bg-muted"
          label={triggerLabel}
          size={ButtonSize.ICON}
          variant={ButtonVariant.UNSTYLED}
        />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 space-y-1 p-2">
        <p className="px-2 pb-1 pt-0.5 text-xs font-medium text-foreground/60">
          Posted on {networks.length} networks
        </p>
        {networks.map((network) => {
          const label =
            formatPlatformLabel(network.platform) ?? network.platform;
          return network.url ? (
            <a
              className="flex items-center justify-between rounded-md px-2 py-1.5 text-sm text-foreground transition-colors hover:bg-muted"
              href={network.url}
              key={network.platform}
              rel="noopener noreferrer"
              target="_blank"
            >
              {label}
              <ArrowUpRight
                aria-hidden="true"
                className="size-4 text-foreground/50"
              />
            </a>
          ) : (
            <span
              className="flex items-center px-2 py-1.5 text-sm text-foreground/60"
              key={network.platform}
            >
              {label}
            </span>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
