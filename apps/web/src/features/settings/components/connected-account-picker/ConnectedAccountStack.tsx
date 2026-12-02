import type { ICredential } from '@genfeedai/contracts/interfaces';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { getConnectedAccountText } from '@ui/display/connected-account/connected-account.util';

interface ConnectedAccountStackProps {
  /** The accounts to show, in order. */
  credentials: ICredential[];
}

/**
 * A table cell for a group of connected accounts: their avatars side by side,
 * then the handle of the only one or how many there are.
 */
export default function ConnectedAccountStack({
  credentials,
}: ConnectedAccountStackProps) {
  if (credentials.length === 0) {
    return <span className="text-sm text-muted-foreground">-</span>;
  }

  const summary =
    credentials.length === 1
      ? getConnectedAccountText(toConnectedAccount(credentials[0])).primary
      : `${credentials.length}`;

  return (
    <span className="flex items-center gap-1.5">
      {credentials.map((credential) => (
        <ConnectedAccountAvatar
          account={toConnectedAccount(credential)}
          isDecorative
          key={credential.id}
          size="xs"
        />
      ))}
      <span className="text-sm text-muted-foreground">{summary}</span>
    </span>
  );
}
