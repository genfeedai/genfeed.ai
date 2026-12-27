import { CredentialPlatform } from '@genfeedai/contracts';
import type {
  IBrand,
  ICredential,
  ILink,
} from '@genfeedai/contracts/interfaces';
import { isAdsOnlyConnection, SocialUrlHelper } from '@genfeedai/helpers';
import type { Brand } from '@genfeedai/models/organization/brand.model';
import type { BrandDetailSocialConnection } from '@genfeedai/props/pages/brand-detail.props';
import type { AccountConnectionStatus } from '@genfeedai/props/pages/brand-integrations.props';

export type BrandOverlayRecord = Brand &
  IBrand & {
    defaultImageModel?: string | null;
    defaultImageToVideoModel?: string | null;
    defaultMusicModel?: string | null;
    defaultVideoModel?: string | null;
    links?: ILink[];
  };

/**
 * Whether a credential should render as an account row at all.
 *
 * The `isDeleted` guard is defensive rather than the real filter: the
 * credential serializer does not expose `isDeleted` in its public fields,
 * so an API payload never actually carries a soft-deleted row for this
 * branch to catch — the server's own tenant-scoped query (`isDeleted:
 * false`) already excludes it before it reaches this function. Keeping the
 * check here costs nothing and protects any caller that builds a
 * credential object outside that path (e.g. a test fixture).
 *
 * The branch that does real work in production is the second one: a row
 * only earns its place once it has *something* to show — a captured
 * platform identity (`externalId`), a live connection, or the name of an
 * ads-only login that has lapsed. A credential with none of these is
 * a pending or abandoned OAuth attempt (the picker step never completed,
 * or the user backed out of it) rather than a real account; an
 * orphan-cleanup job reaps these after a TTL, so the UI does not need to
 * surface them as broken in the meantime.
 *
 * Every other combination is a real, visible account — see
 * `getAccountConnectionStatus` below for how its status (Connected / Needs
 * reconnect / warm-up state) is derived from the same two fields.
 */
export function isVisibleCredentialRow(credential: {
  externalId?: string | null;
  externalName?: string | null;
  isConnected: boolean;
  isDeleted?: boolean;
  platform?: string;
}): boolean {
  if (credential.isDeleted === true) {
    return false;
  }

  return (
    credential.isConnected !== false ||
    Boolean(credential.externalId) ||
    isAdsOnlyConnection(credential)
  );
}

/**
 * `accessTokenExpiry` is unset for platforms that never rotate a token.
 * An unparseable value (`NaN` from `Date`) is treated as expired rather
 * than valid — a malformed timestamp is not proof of a good token.
 */
export function isAccessTokenExpired(
  accessTokenExpiry?: string | null,
): boolean {
  if (!accessTokenExpiry) {
    return false;
  }

  const expiry = new Date(accessTokenExpiry).getTime();
  if (!Number.isFinite(expiry)) {
    return true;
  }

  return expiry <= Date.now();
}

/**
 * The subset of a connection `getAccountConnectionStatus` actually reads.
 * Keeping this narrow (rather than the full `BrandDetailSocialConnection`)
 * lets callers that only have a partial record — e.g. the platform-home
 * page's own connection shape, or `use-brand-detail.ts` before it has
 * built a full connection — call it without first assembling one.
 */
export type AccountConnectionStatusInput = Pick<
  BrandDetailSocialConnection,
  'accountHealth' | 'accessTokenExpiry' | 'externalId' | 'isConnected' | 'name'
> & { platform?: string };

/**
 * A row needs reconnecting when it never captured a platform identity
 * (`externalId`) — including a still-`isConnected` row whose OAuth flow
 * finished without one, e.g. a legacy broken connection — when it has an
 * identity but is no longer connected (a lapsed connection), or when its
 * access token has expired. `isConnected` defaults to connected when
 * omitted so legacy callers that only ever built connected rows keep
 * behaving the same way.
 *
 * A Facebook login that shared no Page has no identity either, but it works
 * for Meta Ads: it reads `adsOnly`, never `connected`, until it lapses.
 *
 * A row with neither an identity nor a connection (pending or abandoned
 * OAuth — the credential exists only because the flow never finished) does
 * not reach this function at all: `buildSocialConnections` hides it before
 * status is ever derived. See `isVisibleCredentialRow` above.
 *
 * Lives alongside `isVisibleCredentialRow` (rather than in the app-layer
 * `account-connection-status.util.ts` that re-exports it) so
 * `packages/hooks` can derive status via the same `packages/hooks` ->
 * `packages/ui` alias it already uses for `buildSocialConnections`.
 */
export function getAccountConnectionStatus(
  connection: AccountConnectionStatusInput,
): AccountConnectionStatus {
  const isAdsOnly = isAdsOnlyConnection({
    externalId: connection.externalId,
    externalName: connection.name,
    platform: connection.platform,
  });
  if (!connection.externalId && !isAdsOnly) {
    return 'needsReconnect';
  }

  // The missing scopes are for publishing, which an ads-only login never does.
  const reconnect = connection.accountHealth?.reconnect;
  if (
    (reconnect?.isAvailable &&
      !(isAdsOnly && reconnect.reason === 'partial_scopes')) ||
    connection.isConnected === false
  ) {
    return 'needsReconnect';
  }

  if (isAccessTokenExpired(connection.accessTokenExpiry)) {
    return 'needsReconnect';
  }

  return isAdsOnly ? 'adsOnly' : 'connected';
}

export function credentialToSocialConnection(
  credential: ICredential,
): BrandDetailSocialConnection {
  return {
    accessTokenExpiry: credential.accessTokenExpiry,
    accountHealth: credential.accountHealth,
    avatarUrl: credential.externalAvatar,
    credentialId: credential.id,
    directMessageCapability: credential.directMessageCapability,
    externalId: credential.externalId,
    handle: credential.externalHandle,
    isConnected: credential.isConnected,
    label: credential.label,
    name: credential.externalName,
    platform: credential.platform,
    postingTimes: credential.postingTimes,
    url: SocialUrlHelper.buildProfileUrl(
      credential.platform,
      credential.externalHandle,
      credential.externalId,
    ),
  };
}

export function buildSocialConnections(
  brand: Pick<BrandOverlayRecord, 'credentials'> | null,
): BrandDetailSocialConnection[] {
  if (!brand) {
    return [];
  }

  // The built-in Genfeed profile channel is not a connected account: it
  // comes with the brand and follows the profile's visibility.
  return (brand.credentials ?? [])
    .filter(
      (credential) =>
        credential.platform !== CredentialPlatform.GENFEED &&
        isVisibleCredentialRow(credential),
    )
    .map(credentialToSocialConnection);
}

export type BrandFormValues = {
  backgroundColor: string;
  defaultImageModel: string;
  defaultImageToVideoModel: string;
  defaultMusicModel: string;
  defaultVideoModel: string;
  description: string;
  fontFamily: string;
  organizationId: string;
  slug: string;
  label: string;
  primaryColor: string;
  secondaryColor: string;
  text: string;
  websiteUrl: string;
};
