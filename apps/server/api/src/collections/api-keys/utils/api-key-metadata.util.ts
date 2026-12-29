import {
  API_KEY_ACTION_ORIGIN_METADATA_KEY,
  API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY,
} from '@genfeedai/contracts';
import {
  AGENT_SIGNUP_API_KEY_KIND,
  API_KEY_ALLOWED_BRANDS_METADATA_KEY,
  CONNECT_GENFEED_VERIFICATION_METADATA_KEY,
  isAgentSignupApiKey,
  isOperatorApiKey,
  OPERATOR_API_KEY_ACCESS_METADATA_KEY,
  OPERATOR_API_KEY_KIND,
} from '@genfeedai/contracts/constants';

function asMetadataRecord(metadata: unknown): Record<string, unknown> {
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>)
    : {};
}

/**
 * Caller-supplied metadata without the keys only the server may write: the
 * action origin and its proof, the brand limit, Connect Genfeed verification
 * and the MCP OAuth session fields.
 */
export function withoutReservedMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!metadata) {
    return undefined;
  }
  const {
    [API_KEY_ACTION_ORIGIN_METADATA_KEY]: _actionOrigin,
    [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: _actionOriginProof,
    [API_KEY_ALLOWED_BRANDS_METADATA_KEY]: _allowedBrandIds,
    [CONNECT_GENFEED_VERIFICATION_METADATA_KEY]: _connectGenfeedVerification,
    kind: _kind,
    [OPERATOR_API_KEY_ACCESS_METADATA_KEY]: _operatorAccess,
    mcpAccessMode: _mcpAccessMode,
    resource: _resource,
    grantId: _grantId,
    clientName: _clientName,
    ...safeMetadata
  } = metadata;
  return safeMetadata;
}

/** A stored key's Connect Genfeed verification, carried onto an update. */
export function existingConnectGenfeedMetadata(
  metadata: unknown,
): Record<string, unknown> {
  const verification =
    asMetadataRecord(metadata)[CONNECT_GENFEED_VERIFICATION_METADATA_KEY];

  return verification &&
    typeof verification === 'object' &&
    !Array.isArray(verification)
    ? { [CONNECT_GENFEED_VERIFICATION_METADATA_KEY]: verification }
    : {};
}

/** A stored MCP OAuth session key's session fields, carried onto an update. */
export function existingMcpOAuthMetadata(
  metadata: unknown,
): Record<string, unknown> {
  const record = asMetadataRecord(metadata);
  if (record.kind !== 'mcp-oauth-session') return {};
  return {
    kind: record.kind,
    resource: record.resource,
    mcpAccessMode: record.mcpAccessMode,
    grantId: record.grantId,
    clientName: record.clientName,
  };
}

/**
 * An operator key's kind and access, carried onto an update or a rotation. An
 * operator key holds the `admin` scope, which passes every route's baseline;
 * only its kind holds it to the reviewed operator routes. A caller-supplied
 * metadata object must never be able to drop that kind.
 */
export function existingOperatorMetadata(
  metadata: unknown,
): Record<string, unknown> {
  if (!isOperatorApiKey(metadata)) return {};
  return {
    kind: OPERATOR_API_KEY_KIND,
    [OPERATOR_API_KEY_ACCESS_METADATA_KEY]:
      asMetadataRecord(metadata)[OPERATOR_API_KEY_ACCESS_METADATA_KEY],
  };
}

/**
 * Keeps an unclaimed agent's key one when its metadata is edited or the key is
 * rotated: only its kind holds it to the routes opened for it.
 */
export function existingAgentSignupMetadata(
  metadata: unknown,
): Record<string, unknown> {
  return isAgentSignupApiKey(metadata)
    ? { kind: AGENT_SIGNUP_API_KEY_KIND }
    : {};
}
