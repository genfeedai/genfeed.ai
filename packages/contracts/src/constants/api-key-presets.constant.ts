export const API_KEY_SCOPE_PRESETS = {
  content: [
    'videos:read',
    'videos:create',
    'images:read',
    'images:create',
    'prompts:read',
    'prompts:create',
    'articles:read',
    'articles:create',
    'brands:read',
    'posts:read',
    'posts:draft',
  ],
  full: [
    'videos:read',
    'videos:create',
    'videos:update',
    'videos:delete',
    'images:read',
    'images:create',
    'images:update',
    'images:delete',
    'prompts:read',
    'prompts:create',
    'prompts:update',
    'prompts:delete',
    'articles:read',
    'articles:create',
    'brands:read',
    'credits:read',
    'posts:read',
    'credentials:read',
    'posts:draft',
    'posts:schedule',
    'posts:approve',
    'posts:publish',
    'analytics:read',
    'ads:read',
  ],
  mcp: [
    'videos:read',
    'videos:create',
    'images:read',
    'images:create',
    'prompts:read',
    'prompts:create',
    'articles:read',
    'articles:create',
    'brands:read',
    'credits:read',
    'posts:draft',
    'posts:schedule',
    'posts:approve',
    'analytics:read',
  ],
  read: [
    'videos:read',
    'images:read',
    'prompts:read',
    'articles:read',
    'brands:read',
    'credits:read',
    'posts:read',
    'credentials:read',
    'analytics:read',
    'ads:read',
  ],
} as const satisfies Record<string, readonly string[]>;

/** Reserved API-key metadata field written only after server-side MCP verification. */
export const CONNECT_GENFEED_VERIFICATION_METADATA_KEY = 'connectGenfeed';

/** API-key `metadata.kind` of the session key minted by the MCP OAuth token exchange. */
export const MCP_OAUTH_SESSION_KIND = 'mcp-oauth-session';

/** API-key `metadata.kind` of the session key Genfeed Desktop signs in with. */
export const DESKTOP_SESSION_API_KEY_KIND = 'desktop-session';

/** API-key `metadata.kind` of a partner key minted by a platform admin. */
export const PARTNER_API_KEY_KIND = 'partner';

/**
 * API-key `metadata.kind` of an operator key: a revocable key a platform
 * superadmin mints for a headless agent. It reaches only the reviewed
 * `/admin/*` operator routes, and today only to read.
 */
export const OPERATOR_API_KEY_KIND = 'operator';

/**
 * API-key `metadata.kind` of the key an agent gets when it opens a workspace
 * itself (#6760). Nobody has signed in for that workspace yet, so the key
 * reaches only the routes marked `@UnclaimedAgentAccess()`.
 */
export const AGENT_SIGNUP_API_KEY_KIND = 'agent-signup';

/** Operator-key metadata field: what the key may do. Only `read` exists. */
export const OPERATOR_API_KEY_ACCESS_METADATA_KEY = 'operatorAccess';

function asMetadataRecord(metadata: unknown): Record<string, unknown> {
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>)
    : {};
}

/** Whether a key's metadata marks it as an operator key. */
export function isOperatorApiKey(metadata: unknown): boolean {
  return asMetadataRecord(metadata).kind === OPERATOR_API_KEY_KIND;
}

/** Whether a key belongs to a workspace an agent opened and nobody claimed. */
export function isAgentSignupApiKey(metadata: unknown): boolean {
  return asMetadataRecord(metadata).kind === AGENT_SIGNUP_API_KEY_KIND;
}

/**
 * Whether an operator key may only read. Anything but an explicit `write`
 * reads as read-only, so a missing or malformed value fails closed.
 */
export function isReadOnlyOperatorApiKey(metadata: unknown): boolean {
  return (
    isOperatorApiKey(metadata) &&
    asMetadataRecord(metadata)[OPERATOR_API_KEY_ACCESS_METADATA_KEY] !== 'write'
  );
}

/**
 * API-key metadata: the only brands this key may reach (#9130). Absent means
 * every brand in the key's organization, new brands included. Written only
 * from a validated `allowedBrandIds` field, never from caller metadata.
 */
export const API_KEY_ALLOWED_BRANDS_METADATA_KEY = 'allowedBrandIds';

/** Most brands one key can be narrowed to. */
export const API_KEY_ALLOWED_BRANDS_MAX = 50;

/**
 * The brand allowlist stored on a key's metadata, or `undefined` for a key
 * that reaches every brand. A malformed value reads as an empty list, so a
 * corrupted restriction fails closed instead of widening the key.
 */
export function readApiKeyAllowedBrandIds(
  metadata: unknown,
): string[] | undefined {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return undefined;
  }
  const value = (metadata as Record<string, unknown>)[
    API_KEY_ALLOWED_BRANDS_METADATA_KEY
  ];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (brandId): brandId is string =>
      typeof brandId === 'string' && brandId.length > 0,
  );
}

/**
 * The brand limit as metadata to carry onto an updated key (#9130); empty for
 * a key without one.
 */
export function apiKeyAllowedBrandsMetadata(
  metadata: unknown,
): Record<string, string[]> {
  const allowedBrandIds = readApiKeyAllowedBrandIds(metadata);
  return allowedBrandIds
    ? { [API_KEY_ALLOWED_BRANDS_METADATA_KEY]: allowedBrandIds }
    : {};
}

// Connector grants never become general-purpose REST write scopes.
export const MCP_MODULE_SCOPES = [
  'ads:write',
  'workflows:read',
  'workflows:write',
  'social-inbox:read',
  'social-inbox:write',
  'knowledge:read',
  'knowledge:write',
  'clips:read',
  'clips:write',
  'skills:write',
  'visual-code:use',
  'agent-chat:write',
] as const;

export const MCP_ACCESS_MODE_METADATA_KEY = 'mcpAccessMode';
/** Session-key metadata: the user allowed organization switching at consent. */
export const MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY =
  'canSwitchOrganizations';
/**
 * Request header an MCP session that may switch organizations sends to act in
 * one of its user's other organizations for a single call, without moving the
 * connection. Honoured only after a live membership check.
 */
export const MCP_ORGANIZATION_HEADER = 'x-genfeed-organization';
/** Session-key metadata: the organization the connection is currently in. */
export const MCP_ACTIVE_ORGANIZATION_METADATA_KEY = 'activeOrganizationId';
/**
 * Email domain of the accounts that may connect to the admin MCP endpoint
 * (`/mcp/admin`). Matched against the verified account email, exactly.
 */
export const MCP_ADMIN_EMAIL_DOMAIN = 'genfeed.ai';
export const MCP_CLAUDE_SCOPE_CEILING: readonly string[] =
  API_KEY_SCOPE_PRESETS.mcp.filter(
    (scope) =>
      !['images:create', 'videos:create', 'prompts:create'].includes(scope),
  );

export type ApiKeyScopePreset = keyof typeof API_KEY_SCOPE_PRESETS;
export type ApiKeyScopePresetValue =
  (typeof API_KEY_SCOPE_PRESETS)[ApiKeyScopePreset][number];

/**
 * Scopes a user may request when creating an API key through the public
 * endpoint — the union of every preset. Deliberately excludes privileged
 * scopes (e.g. `admin`, `credits:provision`, `managed-inference:execute`) and
 * any wildcard: those are reserved for managed/system keys minted server-side,
 * never self-service. Used by CreateApiKeyDto to reject out-of-preset scopes at
 * the request boundary.
 */
export const SELF_SERVICE_API_KEY_SCOPES: readonly string[] = Array.from(
  new Set(Object.values(API_KEY_SCOPE_PRESETS).flat()),
);

/** Active Genfeed API keys one user may hold in an organization. */
export const MAX_ACTIVE_API_KEYS_PER_USER = 10;
