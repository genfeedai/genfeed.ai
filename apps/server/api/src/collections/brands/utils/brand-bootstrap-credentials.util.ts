import { withoutHiddenYoutube } from '@api/action-origin/youtube-app-only.policy';
import { fromPrismaCredentialPlatform } from '@genfeedai/contracts';
import {
  resolveAdsCapability,
  resolveAdsEditCapability,
  resolveDirectMessageCapability,
} from '@genfeedai/helpers';
import { Prisma } from '@genfeedai/prisma';

/**
 * Credential columns the access bootstrap embeds on each brand. Every
 * brand-context consumer reads `selectedBrand.credentials`, so bootstrap
 * brands must carry them. The select is an allowlist: bootstrap rows are
 * plain JSON, not serializer output, so token, secret and OAuth columns
 * must never be reachable from it.
 */
const BOOTSTRAP_CREDENTIAL_SELECT = {
  accessTokenExpiry: true,
  brandId: true,
  createdAt: true,
  description: true,
  externalAvatar: true,
  externalHandle: true,
  externalId: true,
  externalName: true,
  grantedScopes: true,
  grantedScopesCapturedAt: true,
  id: true,
  isConnected: true,
  label: true,
  organizationId: true,
  platform: true,
  postingTimes: true,
  updatedAt: true,
  userId: true,
  warmupRiskLevel: true,
  warmupScore: true,
  warmupState: true,
} satisfies Prisma.CredentialSelect;

/**
 * Columns whose write changes what a bootstrap brand embeds: every selected
 * column, plus `isDeleted`, which decides whether the row is embedded at all.
 */
const BOOTSTRAP_CREDENTIAL_VISIBLE_COLUMNS: ReadonlySet<string> = new Set([
  ...Object.keys(BOOTSTRAP_CREDENTIAL_SELECT),
  'isDeleted',
]);

/**
 * True when a credential write can change the access bootstrap payload, so
 * the caller must invalidate the organization's cached bootstrap. Token,
 * OAuth-state and warm-up-signal writes are not embedded and do not qualify.
 */
export function isBootstrapCredentialWrite(update: unknown): boolean {
  if (!update || typeof update !== 'object') {
    return false;
  }
  return Object.keys(update).some((column) =>
    BOOTSTRAP_CREDENTIAL_VISIBLE_COLUMNS.has(column),
  );
}

type BootstrapCredentialRow = Prisma.CredentialGetPayload<{
  select: typeof BOOTSTRAP_CREDENTIAL_SELECT;
}>;

/**
 * Prisma stores `platform` SCREAMING; brand-context consumers compare against
 * the lowercase domain enum, same as the credential serializer emits.
 */
function toBootstrapCredential(
  credential: BootstrapCredentialRow,
): Record<string, unknown> {
  // The scope list is read only to derive the verdicts; it is not embedded.
  const { grantedScopes, grantedScopesCapturedAt, ...embedded } = credential;
  const platform = fromPrismaCredentialPlatform(credential.platform);
  const grant = platform
    ? { grantedScopes, grantedScopesCapturedAt, platform }
    : undefined;
  return {
    ...embedded,
    adsCapability: grant && resolveAdsCapability(grant),
    adsEditCapability: grant && resolveAdsEditCapability(grant),
    directMessageCapability: grant && resolveDirectMessageCapability(grant),
    platform,
  };
}

/**
 * Which live credentials are worth embedding. A row that is neither connected
 * nor identified is a pending or abandoned OAuth start: every Connect click
 * creates one, and it stays until the next attempt reaps it. The app hides
 * these rows (`isVisibleCredentialRow`), so embedding them would only show an
 * extra, nameless account in every list that reads the bootstrap directly.
 */
export const BOOTSTRAP_CREDENTIAL_VISIBLE: Prisma.CredentialWhereInput[] = [
  { isConnected: true },
  { externalId: { not: null } },
  // A lapsed ads-only Facebook login: named, but bound to no Page.
  { externalName: { not: null }, platform: 'FACEBOOK' },
];

export function bootstrapCredentialInclude(organizationId: string) {
  return {
    orderBy: { createdAt: 'asc' as const },
    select: BOOTSTRAP_CREDENTIAL_SELECT,
    where: {
      OR: BOOTSTRAP_CREDENTIAL_VISIBLE,
      isDeleted: false,
      organizationId,
    },
  };
}

export function mapBootstrapCredentials(
  credentials: unknown,
): Record<string, unknown>[] {
  if (!Array.isArray(credentials)) {
    return [];
  }
  const mapped = credentials.flatMap((credential) => {
    if (!credential || typeof credential !== 'object') {
      return [];
    }
    return [toBootstrapCredential(credential as BootstrapCredentialRow)];
  });
  return withoutHiddenYoutube(mapped, ({ platform }) => platform);
}
