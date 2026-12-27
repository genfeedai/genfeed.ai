import {
  getBrandOrganizationId,
  getBrandOrganizationSlug,
} from '@contexts/user/brand-context/brand-context.helpers';
import {
  ActionOrigin,
  API_KEY_ACTION_ORIGIN_METADATA_KEY,
} from '@genfeedai/contracts';
import {
  API_KEY_SCOPE_PRESETS,
  CONNECT_GENFEED_VERIFICATION_METADATA_KEY,
  MCP_OAUTH_SESSION_KIND,
} from '@genfeedai/contracts/constants';
import type { IBrand, ICredential } from '@genfeedai/contracts/interfaces';
import type { ApiKey } from '@genfeedai/models/auth/api-key.model';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type {
  ConnectGenfeedMetadata,
  OperationalHomeScope,
  VerifiedMcpConnection,
} from '@/props/home/operational-home.props';

export type {
  OperationalHomeScope,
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

export function needsAttentionCredential(credential: ICredential): boolean {
  if (!credential.isConnected) {
    return true;
  }

  return (
    credential.accountHealth?.reconnect?.isAvailable === true ||
    credential.accountHealth?.riskLevel === 'high'
  );
}
