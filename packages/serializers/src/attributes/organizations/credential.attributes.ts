import { fromPrismaCredentialPlatform } from '@genfeedai/contracts';
import type {
  AdsCapability,
  DirectMessageCapability,
  DirectMessageCapabilityInput,
} from '@genfeedai/contracts/interfaces';
import {
  createEntityAttributes,
  resolveAdsCapability,
  resolveAdsEditCapability,
  resolveDirectMessageCapability,
} from '@genfeedai/helpers';

/**
 * Prisma `credentials.platform` is SCREAMING; API JSON stays domain lowercase.
 * Serializer configs register this under `attributeTransforms.platform` so
 * the wire value is normalized before ts-jsonapi reads listed attributes.
 */
export function mapSerializedCredentialPlatform(record: {
  platform?: unknown;
}): string | undefined {
  if (typeof record.platform !== 'string' || record.platform.length === 0) {
    return undefined;
  }

  const mapped = fromPrismaCredentialPlatform(record.platform);
  if (!mapped) {
    throw new Error(`Unknown credential platform: ${record.platform}`);
  }

  return mapped;
}

/**
 * True when a provider grant was persisted (a token exists) but never
 * resolved to a specific account (no `externalId`) and so was never marked
 * connected — the shape `InstagramController.resolveAuthorizedAccount`
 * leaves behind when several eligible accounts are equally plausible. It is
 * computed here, from persisted columns, rather than left for a caller to
 * infer from `isConnected` alone: `isConnected` can also be `false` for
 * other reasons (a lapsed token, a never-completed OAuth attempt), none of
 * which have an operator selection waiting to be made. `externalId` already
 * being absent is what makes this reliable even if a later step (e.g. a
 * signal refresh) flips `isConnected` back to false on an otherwise-resolved
 * row — that row keeps its `externalId` and this stays `false`.
 *
 * Runs after the `platform` transform, so `record.platform` here is already
 * the lowercase domain value.
 */
export function computeNeedsAccountSelection(
  record: Record<string, unknown>,
): boolean {
  return (
    record.isConnected === false &&
    Boolean(record.accessToken) &&
    !record.externalId
  );
}

function readScopeGrant(
  record: Record<string, unknown>,
): DirectMessageCapabilityInput | undefined {
  if (typeof record.platform !== 'string') {
    return undefined;
  }

  const capturedAt = record.grantedScopesCapturedAt;

  return {
    grantedScopes: Array.isArray(record.grantedScopes)
      ? record.grantedScopes.filter(
          (scope): scope is string => typeof scope === 'string',
        )
      : [],
    grantedScopesCapturedAt:
      capturedAt instanceof Date || typeof capturedAt === 'string'
        ? capturedAt
        : null,
    platform: record.platform,
  };
}

/**
 * DM read capability from the stored grant (see
 * `resolveDirectMessageCapability`). Derived here so the raw scope list never
 * leaves the API; only the verdict does. Runs after the `platform` transform.
 */
export function computeDirectMessageCapability(
  record: Record<string, unknown>,
): DirectMessageCapability | undefined {
  const grant = readScopeGrant(record);
  return grant && resolveDirectMessageCapability(grant);
}

/** Ads read capability, derived here for the same reason. */
export function computeAdsCapability(
  record: Record<string, unknown>,
): AdsCapability | undefined {
  const grant = readScopeGrant(record);
  return grant && resolveAdsCapability(grant);
}

/** Ads edit capability, derived here for the same reason. */
export function computeAdsEditCapability(
  record: Record<string, unknown>,
): AdsCapability | undefined {
  const grant = readScopeGrant(record);
  return grant && resolveAdsEditCapability(grant);
}

const publicFields = [
  'organizationId',
  'brandId',
  'userId',
  'platform',
  'externalId',
  'externalHandle',
  'externalName',
  'externalAvatar',
  'needsAccountSelection',
  'directMessageCapability',
  'adsCapability',
  'adsEditCapability',
  'accessTokenExpiry',
  'label',
  'description',
  'postingTimes',
  'accountHealth',
  'warmupAssessedAt',
  'warmupRiskLevel',
  'warmupScore',
  'warmupSignals',
  'warmupState',
  'warmupThresholds',
  'isConnected',
];

export const credentialAttributes = createEntityAttributes(publicFields);

export const credentialInstagramAttributes = createEntityAttributes([
  'label',
  'category',
  'username',
  'image',
  'platform',
  'isAlreadyConnected',
]);

export const credentialInstagramAudioAttributes = createEntityAttributes([
  'title',
  'artist',
  'durationMs',
  'audioType',
  'coverArtworkUrl',
  'previewUrl',
  'igUsername',
  'isAdsEligible',
]);

export const credentialOAuthAttributes = createEntityAttributes(['url']);
