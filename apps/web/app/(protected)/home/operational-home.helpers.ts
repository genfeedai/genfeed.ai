import {
  getBrandOrganizationId,
  getBrandOrganizationSlug,
} from '@contexts/user/brand-context/brand-context.helpers';
import {
  ActionOrigin,
  API_KEY_ACTION_ORIGIN_METADATA_KEY,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  API_KEY_SCOPE_PRESETS,
  CONNECT_GENFEED_VERIFICATION_METADATA_KEY,
  MCP_OAUTH_SESSION_KIND,
} from '@genfeedai/contracts/constants';
import type {
  IActivity,
  IBrand,
  ICredential,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import type { ApiKey } from '@genfeedai/models/auth/api-key.model';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type {
  ConnectGenfeedMetadata,
  CredentialHealthSummary,
  OperationalHomeScope,
  UpcomingScheduleDay,
  VerifiedMcpConnection,
} from '@/props/home/operational-home.props';

export type {
  CredentialHealthSummary,
  OperationalHomeScope,
  UpcomingScheduleDay,
  VerifiedMcpConnection,
} from '@/props/home/operational-home.props';

export function resolveOperationalHomeScope({
  accessOrganizationId,
  brands,
  organizationId,
  selectedBrand,
}: {
  accessOrganizationId?: string;
  brands: IBrand[];
  organizationId?: string;
  selectedBrand?: IBrand | null;
}): OperationalHomeScope {
  const scopedOrganizationId = organizationId || accessOrganizationId || '';
  const brand =
    [selectedBrand, ...brands].find(
      (candidate) =>
        candidate && getBrandOrganizationId(candidate) === scopedOrganizationId,
    ) ?? undefined;

  return {
    brand,
    brandSlug: brand?.slug || undefined,
    organizationId: scopedOrganizationId,
    orgSlug: getBrandOrganizationSlug(brand),
  };
}

function getConnectGenfeedMetadata(
  metadata: Record<string, unknown> | undefined,
  notBefore: number,
  now: number,
): ConnectGenfeedMetadata | null {
  const connectGenfeed = metadata?.[CONNECT_GENFEED_VERIFICATION_METADATA_KEY];

  if (
    !isRecord(connectGenfeed) ||
    connectGenfeed.transport !== 'streamable-http' ||
    typeof connectGenfeed.lastVerifiedAt !== 'string'
  ) {
    return null;
  }

  const verifiedAt = Date.parse(connectGenfeed.lastVerifiedAt);

  if (
    !Number.isFinite(verifiedAt) ||
    verifiedAt < notBefore ||
    verifiedAt > now
  ) {
    return null;
  }

  return {
    lastVerifiedAt: connectGenfeed.lastVerifiedAt,
    transport: 'streamable-http',
  };
}

function getApiKeyOrganizationId(apiKey: ApiKey): string | undefined {
  return typeof apiKey.organization === 'string'
    ? apiKey.organization
    : apiKey.organization?.id;
}

function isUsableApiKey(
  apiKey: ApiKey,
  organizationId: string,
  now: number,
): boolean {
  const expiresAt = apiKey.expiresAt ? Date.parse(apiKey.expiresAt) : null;
  const isExpired =
    expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= now);

  return (
    apiKey.isActive &&
    !apiKey.isRevoked &&
    getApiKeyOrganizationId(apiKey) === organizationId &&
    !isExpired
  );
}

function readMetadataString(apiKey: ApiKey, key: string): string | null {
  const value = apiKey.metadata?.[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * The OAuth token exchange mints a session key; the MCP server authenticates
 * every request through the API key guard, which stamps `lastUsedAt`. A used
 * session key therefore proves the agent completed OAuth and reached Genfeed.
 * The `mcp` action origin is server-signed and stripped from user-supplied
 * metadata, so a relabelled personal key cannot pass as an OAuth session.
 */
function getOAuthSessionConnection(
  apiKey: ApiKey,
): VerifiedMcpConnection | null {
  if (
    apiKey.metadata?.kind !== MCP_OAUTH_SESSION_KIND ||
    apiKey.metadata[API_KEY_ACTION_ORIGIN_METADATA_KEY] !== ActionOrigin.MCP ||
    !apiKey.lastUsedAt
  ) {
    return null;
  }
  if (!Number.isFinite(Date.parse(apiKey.lastUsedAt))) {
    return null;
  }

  return {
    apiKey,
    clientName: readMetadataString(apiKey, 'clientName'),
    connectionId: readMetadataString(apiKey, 'grantId') ?? apiKey.id,
    method: 'oauth',
    verifiedAt: apiKey.lastUsedAt,
  };
}

function getManualKeyConnection(
  apiKey: ApiKey,
  now: number,
): VerifiedMcpConnection | null {
  const createdAt = Date.parse(apiKey.createdAt);
  const hasRequiredScopes = API_KEY_SCOPE_PRESETS.mcp.every((scope) =>
    apiKey.scopes.includes(scope),
  );
  const verification = Number.isFinite(createdAt)
    ? getConnectGenfeedMetadata(apiKey.metadata, createdAt, now)
    : null;

  if (!hasRequiredScopes || !verification) {
    return null;
  }

  return {
    apiKey,
    clientName: null,
    connectionId: apiKey.id,
    method: 'manual-key',
    verifiedAt: verification.lastVerifiedAt,
  };
}

/** Every agent connection in the organization, in API-key list order. */
export function getVerifiedMcpConnections(
  apiKeys: ApiKey[],
  organizationId: string,
  now = Date.now(),
): VerifiedMcpConnection[] {
  return apiKeys.flatMap((apiKey) => {
    if (!isUsableApiKey(apiKey, organizationId, now)) {
      return [];
    }
    const connection =
      getOAuthSessionConnection(apiKey) ?? getManualKeyConnection(apiKey, now);
    return connection ? [connection] : [];
  });
}

export function getVerifiedMcpConnection(
  apiKeys: ApiKey[],
  organizationId: string,
  now = Date.now(),
): VerifiedMcpConnection | null {
  return getVerifiedMcpConnections(apiKeys, organizationId, now)[0] ?? null;
}

export function getCredentialBadge(credential: ICredential): {
  status: 'connected' | 'disconnected' | 'healthy' | 'needs_attention';
} {
  if (!credential.isConnected) {
    return { status: 'disconnected' };
  }

  if (credential.accountHealth?.riskLevel === 'high') {
    return { status: 'needs_attention' };
  }

  if (
    credential.accountHealth?.state === 'healthy' ||
    credential.accountHealth?.riskLevel === 'low'
  ) {
    return { status: 'healthy' };
  }

  // Connected but health unknown — blue info chip, never colorless outline.
  return { status: 'connected' };
}

export function needsAttentionCredential(credential: ICredential): boolean {
  if (!credential.isConnected) {
    return true;
  }

  return credential.accountHealth?.riskLevel === 'high';
}

export function getActivityBadge(activity: IActivity): {
  status: 'completed' | 'failed' | 'in_progress' | 'recorded';
} {
  const key = (activity.key ?? '').toLowerCase();
  const normalized = (activity.status ?? activity.value ?? key).toLowerCase();

  if (
    normalized.includes('fail') ||
    normalized.includes('error') ||
    key.endsWith('-failed')
  ) {
    return { status: 'failed' };
  }

  if (
    normalized.includes('pending') ||
    normalized.includes('processing') ||
    key.endsWith('-processing') ||
    key.endsWith('-created')
  ) {
    return { status: 'in_progress' };
  }

  if (
    normalized.includes('complete') ||
    normalized.includes('publish') ||
    normalized.includes('success') ||
    normalized.includes('generated') ||
    key.endsWith('-completed') ||
    key.endsWith('-generated') ||
    key.endsWith('-published')
  ) {
    return { status: 'completed' };
  }

  // Generic log entry — blue info chip so the activity list isn't monochrome.
  return { status: 'recorded' };
}

/**
 * Buckets scheduled channel targets into local calendar days starting at
 * `windowStart` (a local start-of-day). Boundaries are advanced with
 * `setDate` per day rather than 24h arithmetic so a DST shift cannot move a
 * send into the neighboring bucket.
 */
export function summarizeUpcomingSchedule(
  releases: IReleaseGroup[],
  windowStart: Date,
  dayCount = 7,
): UpcomingScheduleDay[] {
  const days: UpcomingScheduleDay[] = [];
  const buckets: Array<{
    day: UpcomingScheduleDay;
    end: number;
    start: number;
  }> = [];

  let cursor = new Date(windowStart);
  for (let index = 0; index < dayCount; index += 1) {
    const next = new Date(cursor);
    next.setDate(next.getDate() + 1);

    const day: UpcomingScheduleDay = { count: 0, date: cursor };
    days.push(day);
    buckets.push({ day, end: next.getTime(), start: cursor.getTime() });
    cursor = next;
  }

  for (const release of releases) {
    for (const target of release.targets ?? []) {
      if (target.executionState !== TargetExecutionState.SCHEDULED) {
        continue;
      }

      // A target-only schedule still lands; a release-level schedule covers
      // targets without their own instant — same fallback the calendar uses.
      const instant = target.scheduledAt ?? release.scheduledAt;
      const time = instant ? Date.parse(instant) : Number.NaN;
      if (!Number.isFinite(time)) {
        continue;
      }

      const bucket = buckets.find(
        (candidate) => time >= candidate.start && time < candidate.end,
      );
      if (bucket) {
        bucket.day.count += 1;
      }
    }
  }

  return days;
}

export function summarizeCredentialHealth(
  credentials: ICredential[],
): CredentialHealthSummary {
  return credentials.reduce<CredentialHealthSummary>(
    (summary, credential) => {
      summary.total += 1;

      if (!credential.isConnected) {
        summary.attention += 1;
        return summary;
      }

      if (credential.accountHealth?.riskLevel === 'high') {
        summary.attention += 1;
      } else if (
        credential.accountHealth?.state === 'healthy' ||
        credential.accountHealth?.riskLevel === 'low'
      ) {
        summary.healthy += 1;
      } else {
        summary.unknown += 1;
      }

      return summary;
    },
    {
      attention: 0,
      healthy: 0,
      total: 0,
      unknown: 0,
    },
  );
}

/** The API already folds post lifecycles; fold duplicate outcome notifications too. */
export function summarizeWorkspaceActivity(
  activities: IActivity[],
): IActivity[] {
  const seen = new Set<string>();
  return [...activities]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .filter((activity) => {
      const outcome = getActivityBadge(activity).status;
      const identity =
        activity.entityId && activity.entityModel
          ? JSON.stringify([
              activity.organizationId,
              activity.brandId,
              activity.entityModel.toLowerCase(),
              activity.entityId,
              outcome,
            ])
          : activity.id;
      if (seen.has(identity)) return false;
      seen.add(identity);
      return true;
    });
}
