import { formatPlatformLabel } from '@genfeedai/contracts';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import CreatorNetworkList, {
  type CreatorNetworkLink,
} from './CreatorNetworkList';

/** Up to this many networks show a picture each; more show two and a "+N". */
export const MAX_STACKED_NETWORKS = 3;
const SHOWN_WHEN_MORE = 2;

interface CreatorNetworkStackProps {
  avatarUrl?: string;
  handle: string;
  /** Where the post went out, one picture each; `url` is its own post. */
  networks: readonly CreatorNetworkLink[];
  /** What the pictures and their logos are cut out with: the surface behind them. */
  size?: 'lg' | 'md';
  surface?: 'media' | 'card';
}

/**
 * The account's picture with the network's own logo on its corner, the shared
 * ConnectedAccountAvatar. A post on several networks stacks one picture per
 * network, the first on top so every logo stays visible; past three it shows
 * two and a "+N" that opens the list of every post.
 */
export default function CreatorNetworkStack({
  avatarUrl,
  handle,
  networks,
  size = 'md',
  surface = 'media',
}: CreatorNetworkStackProps): React.ReactElement {
  const isCollapsed = networks.length > MAX_STACKED_NETWORKS;
  const shown = isCollapsed ? networks.slice(0, SHOWN_WHEN_MORE) : networks;
  const names = networks
    .map((n) => formatPlatformLabel(n.platform) ?? n.platform)
    .join(', ');

  return (
    <span
      className="inline-flex shrink-0 items-center"
      style={
        {
          '--avatar-gap':
            surface === 'media' ? 'rgb(0 0 0 / 0.55)' : 'hsl(var(--card))',
        } as React.CSSProperties
      }
    >
      <span className="sr-only">{`@${handle} on ${names}`}</span>
      <span aria-hidden="true" className="flex items-center">
        {shown.map((network, index) => (
          <span
            className="relative -ml-1.5 first:ml-0"
            key={network.platform}
            style={{ zIndex: shown.length - index }}
          >
            <ConnectedAccountAvatar
              account={{ avatarUrl, handle, platform: network.platform }}
              className="ring-2 ring-[var(--avatar-gap)]"
              isDecorative
              size={size}
            />
          </span>
        ))}
      </span>
      {isCollapsed ? (
        <CreatorNetworkList
          avatarUrl={avatarUrl}
          handle={handle}
          networks={networks}
          triggerLabel={`+${networks.length - SHOWN_WHEN_MORE}`}
        />
      ) : null}
    </span>
  );
}
