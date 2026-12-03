import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import type { ConditionalCredentialWriter } from '@api/collections/credentials/credentials.port';

/**
 * How long a refresh the provider rejected waits before it re-reads the stored
 * credential. A refresh that lost a race is rejected after the winner already
 * consumed the refresh token, but the winner's database write can still be in
 * flight.
 */
export const REFRESH_RACE_GRACE_MS = 750;

/** How often a disconnect re-reads the credential when a peer keeps writing it. */
const DISCONNECT_ATTEMPTS = 3;

/** What a refresh needs to remember about the row it loaded. */
export type LoadedCredential = {
  accessToken?: string | null;
  id: string;
  refreshToken?: string | null;
};

export type RefreshDisconnectOutcome = {
  /** Whether this call wrote `isConnected: false`. */
  isDisconnected: boolean;
  /** The credential a peer's refresh stored, when one did. */
  refreshed: CredentialDocument | null;
};

export type RefreshDisconnectOptions = {
  /** What the failed refresh loaded and sent to the provider. */
  loaded: LoadedCredential;
  organizationId: string;
  /** Reads the stored credential again, deleted or disconnected ones included. */
  readStored: () => Promise<CredentialDocument | null>;
  /** True when `stored` holds a token a peer's refresh issued after `loaded`. */
  isRefreshedByPeer: (
    stored: CredentialDocument,
    loaded: LoadedCredential,
  ) => boolean;
  writer: ConditionalCredentialWriter;
  /** Overrides the wait before the second read. */
  graceMs?: number;
};

/**
 * Disconnects a channel whose provider refused its refresh token, unless a
 * concurrent refresh stored a new one. A provider that rotates the refresh
 * token on every refresh refuses the loser of a race with the winner's spent
 * token; the winner's write can land after the loser's last read.
 *
 * The disconnect matches on the `updatedAt` this call read, so a peer's write
 * in between wins: the call reads again and returns the peer's credential
 * instead of disconnecting a channel the provider still serves. After
 * `DISCONNECT_ATTEMPTS` lost matches it leaves the channel connected; the next
 * refresh reads it again.
 */
export async function disconnectUnlessRefreshedByPeer(
  options: RefreshDisconnectOptions,
): Promise<RefreshDisconnectOutcome> {
  const { loaded, organizationId, writer } = options;

  for (let attempt = 0; attempt < DISCONNECT_ATTEMPTS; attempt += 1) {
    const { refreshed, stored } = await findRefreshedByPeer(options);
    if (refreshed) {
      return { isDisconnected: false, refreshed };
    }

    // Already disconnected by a refresh in another process, or deleted.
    if (!stored || stored.isConnected === false) {
      return { isDisconnected: false, refreshed: null };
    }

    const isDisconnected = await writer.patchIfUnchanged(
      loaded.id,
      organizationId,
      new Date(stored.updatedAt),
      { isConnected: false },
    );
    if (isDisconnected) {
      return { isDisconnected: true, refreshed: null };
    }
  }

  // The credential kept changing under this call without a usable token.
  // Leave it connected: the next refresh reads it again.
  return { isDisconnected: false, refreshed: null };
}

async function findRefreshedByPeer(options: RefreshDisconnectOptions): Promise<{
  refreshed: CredentialDocument | null;
  stored: CredentialDocument | null;
}> {
  let stored: CredentialDocument | null = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) =>
        setTimeout(resolve, options.graceMs ?? REFRESH_RACE_GRACE_MS),
      );
    }

    stored = await options.readStored();

    if (
      stored?.accessToken &&
      stored.isConnected !== false &&
      options.isRefreshedByPeer(stored, options.loaded)
    ) {
      return { refreshed: stored, stored };
    }
  }

  return { refreshed: null, stored };
}
