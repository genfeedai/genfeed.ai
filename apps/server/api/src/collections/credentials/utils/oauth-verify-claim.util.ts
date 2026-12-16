import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { OAUTH_STATE_TTL_MS } from '@api/collections/credentials/constants/oauth.constants';
import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import type {
  CredentialsService,
  OAuthCredentialScope,
  PendingOAuthCredential,
} from '@api/collections/credentials/services/credentials.service';
import { requireCredentialRelationId } from '@api/collections/credentials/utils/credential-persistence.util';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type CredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { isReservedExternalConnectionOAuthState } from '@genfeedai/helpers/integrations/external-connection-request.helper';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** How long a second verify waits for the request that claimed the state. */
export const OAUTH_VERIFY_CLAIM_WAIT_MS = 15_000;
const OAUTH_VERIFY_CLAIM_POLL_MS = 250;
const CLAIMED_OAUTH_STATE_PREFIX = 'claimed:';
const VERIFIED_OAUTH_STATE_PREFIX = 'verified:';

export type PendingOAuthFilter = {
  brandId?: { in: string[] };
  isConnected: false;
  oauthState: string;
  organizationId: string;
  platform: CredentialPlatform;
  updatedAt: { gte: Date };
  userId: string;
};

/** The authenticated user a provider callback arrives for. */
export type OAuthCallbackCaller = Pick<
  AuthenticatedUser,
  'allowedBrandIds' | 'id' | 'organizationId' | 'userId'
>;

/** Only the user who started a connection, on a brand they may reach, may finish it. */
export const oauthCallerScope = (
  caller: OAuthCallbackCaller,
): OAuthCredentialScope => ({
  allowedBrandIds: caller.allowedBrandIds,
  organizationId: caller.organizationId,
  userId: caller.userId ?? caller.id,
});

export type OAuthVerifyClaim =
  | { alreadyConnected: false; credential: PendingOAuthCredential }
  | { alreadyConnected: true; credential: CredentialDocument };

type OAuthVerifyClaimStore = Pick<
  CredentialsService,
  'claimPendingOAuthCredential' | 'findOne'
>;

type OAuth1VerifyClaimStore = OAuthVerifyClaimStore &
  Pick<CredentialsService, 'findOAuth1VerifyCredential'>;

/** The row a verify request owns once it won the claim. Never equals a state. */
const claimedOAuthState = (state: string): string =>
  `${CLAIMED_OAUTH_STATE_PREFIX}${state}`;

/**
 * What a verify endpoint writes to `oauthState` when its claim is settled,
 * in place of clearing it. The row keeps a trace of the claim, so a second
 * verify that lost the race and looks the row up after the winner finished
 * still finds the account instead of answering "invalid state". Like the claim
 * marker it never equals a real state, so it cannot be claimed again.
 */
export const verifiedOAuthState = (state: string): string =>
  `${VERIFIED_OAUTH_STATE_PREFIX}${state}`;

/**
 * The marker to carry over when a claimed row is reconciled into a connected
 * account (it may still hold the claim marker, or the settled one), else null.
 */
export const carriedOAuthState = (
  oauthState: string | null | undefined,
): string | null =>
  oauthState?.startsWith(VERIFIED_OAUTH_STATE_PREFIX) ||
  oauthState?.startsWith(CLAIMED_OAUTH_STATE_PREFIX)
    ? oauthState
    : null;

/** The pending-connection lookup, or null when the state cannot match. */
export function buildPendingOAuthFilter(
  state: string,
  platform: CredentialPlatform,
  scope: OAuthCredentialScope,
): PendingOAuthFilter | null {
  if (
    typeof state !== 'string' ||
    !state.trim() ||
    isReservedExternalConnectionOAuthState(state)
  ) {
    return null;
  }

  return {
    ...brandRestrictionWhere(scope),
    isConnected: false,
    oauthState: state,
    organizationId: requireCredentialRelationId(
      scope.organizationId,
      'organizationId',
    ),
    platform,
    updatedAt: { gte: new Date(Date.now() - OAUTH_STATE_TTL_MS) },
    userId: requireCredentialRelationId(scope.userId, 'userId'),
  };
}

/** The same lookup, once the row carries the claim marker instead of the state. */
export const claimedPendingOAuthFilter = (
  filter: PendingOAuthFilter,
): PendingOAuthFilter => ({
  ...filter,
  oauthState: claimedOAuthState(filter.oauthState),
});

/**
 * The lookup for a row a verify request has taken: it holds the claim marker
 * while the provider exchange runs, and the settled marker after it finished.
 */
const claimTraceFilter = (filter: PendingOAuthFilter) => ({
  ...(filter.brandId ? { brandId: filter.brandId } : {}),
  oauthState: {
    in: [
      claimedOAuthState(filter.oauthState),
      verifiedOAuthState(filter.oauthState),
    ],
  },
  organizationId: filter.organizationId,
  platform: filter.platform,
  updatedAt: filter.updatedAt,
  userId: filter.userId,
});

export function toPendingOAuthCredential(
  credential: CredentialDocument | null,
): PendingOAuthCredential | null {
  if (
    !credential?.brandId ||
    !credential.organizationId ||
    !credential.userId
  ) {
    return null;
  }

  return credential as PendingOAuthCredential;
}

/**
 * Claim the pending row with one conditional write: the `where` repeats every
 * condition of the lookup, so exactly one of any number of concurrent callers
 * sees `count === 1`.
 */
export const claimPendingOAuthRow = traced(
  'claimPendingOAuthRow',
  async (
    prisma: Pick<PrismaService, 'credential'>,
    filter: PendingOAuthFilter,
  ): Promise<boolean> => {
    const platform = toPrismaCredentialPlatform(filter.platform);
    if (!platform) {
      return false;
    }

    const where: Prisma.CredentialWhereInput = {
      brandId: filter.brandId ?? { not: null },
      isConnected: false,
      isDeleted: false,
      oauthState: filter.oauthState,
      organizationId: filter.organizationId,
      platform,
      updatedAt: filter.updatedAt,
      userId: filter.userId,
    };

    // sql-risk-audit: ignore bulk-write-tenant-review -- A compare-and-set on one pending row: the single-use oauthState (and the row's updatedAt) pick the row, isDeleted is false, and the caller's organization, user and allowed brands narrow it. count === 1 is the claim.
    const { count } = await prisma.credential.updateMany({
      data: { oauthState: claimedOAuthState(filter.oauthState) },
      where,
    });

    return count === 1;
  },
);

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The state was already claimed. While the claiming request is still talking
 * to the provider its row carries the claim marker: wait for it to settle. A
 * row that already settled answers at once, whether the request connected the
 * account or left it waiting for the user to pick one. A state with no marker
 * is unknown, expired or never claimed, and never answers with some other
 * account; a claim that was given back (the exchange failed) ends the wait.
 */
const awaitClaimingRequest = traced(
  'awaitClaimingRequest',
  async (
    store: OAuthVerifyClaimStore,
    filter: PendingOAuthFilter,
  ): Promise<CredentialDocument | null> => {
    const settledState = verifiedOAuthState(filter.oauthState);
    const deadline = Date.now() + OAUTH_VERIFY_CLAIM_WAIT_MS;
    do {
      const row = await store.findOne(claimTraceFilter(filter));
      if (!row) {
        return null;
      }
      if (row.oauthState === settledState || row.isConnected) {
        return row;
      }
      await pause(OAUTH_VERIFY_CLAIM_POLL_MS);
    } while (Date.now() < deadline);
    return null;
  },
);

/**
 * Shared first step of every OAuth verify endpoint. The caller either owns the
 * pending connection (and goes on to exchange the code), or another request
 * for the same state owns it and `alreadyConnected` carries the account that
 * request connected. Null means the state is unknown, expired or used.
 */
export const claimOAuthVerifyCredential = traced(
  'claimOAuthVerifyCredential',
  async (
    store: OAuthVerifyClaimStore,
    state: string,
    platform: CredentialPlatform,
    caller: OAuthCallbackCaller,
  ): Promise<OAuthVerifyClaim | null> => {
    const scope = oauthCallerScope(caller);
    const claimed = await store.claimPendingOAuthCredential(
      state,
      platform,
      scope,
    );
    if (claimed) {
      return { alreadyConnected: false, credential: claimed };
    }

    const filter = buildPendingOAuthFilter(state, platform, scope);
    if (!filter) {
      return null;
    }
    const connected = await awaitClaimingRequest(store, filter);
    return connected ? { alreadyConnected: true, credential: connected } : null;
  },
);

/** The state a row was issued with, whichever marker it carries now. */
const rawOAuthState = (
  oauthState: string | null | undefined,
): string | null => {
  const raw = oauthState
    ?.replace(CLAIMED_OAUTH_STATE_PREFIX, '')
    .replace(VERIFIED_OAUTH_STATE_PREFIX, '');
  return raw || null;
};

/**
 * `claimOAuthVerifyCredential` for an OAuth 1.0a callback, which names its
 * row by the request token the provider issued instead of by the state. The
 * row found that way is claimed through its state, so of two verifies of one
 * request token only one may spend it, and the other answers with the account
 * the first connected.
 */
export const claimOAuth1VerifyCredential = traced(
  'claimOAuth1VerifyCredential',
  async (
    store: OAuth1VerifyClaimStore,
    oauthToken: string,
    platform: CredentialPlatform,
    caller: OAuthCallbackCaller,
  ): Promise<OAuthVerifyClaim | null> => {
    const row = await store.findOAuth1VerifyCredential(
      oauthToken,
      platform,
      oauthCallerScope(caller),
    );
    const state = rawOAuthState(row?.oauthState);
    return state
      ? claimOAuthVerifyCredential(store, state, platform, caller)
      : null;
  },
);
