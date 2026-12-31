import { ApiKeyScope } from '@genfeedai/contracts';
import {
  API_KEY_SCOPE_PRESETS,
  MCP_CLAUDE_SCOPE_CEILING,
  MCP_MODULE_SCOPES,
} from '@genfeedai/contracts/constants';
import type { McpResourceIdentifierResolution } from '@genfeedai/contracts/interfaces';

const MCP_PATH_SUFFIX_PATTERN = /\/mcp(?:\/claude|\/admin|\/chatgpt)?\/*$/i;

/**
 * Environment variables consulted, in order, for the public MCP URL. The
 * API (OAuth authorization server) and the MCP server MUST read the same
 * list in the same order so the `resource` they advertise and enforce is
 * identical (#4553).
 */
export const MCP_RESOURCE_URL_ENV_KEYS = [
  'GENFEEDAI_MCP_PUBLIC_URL',
  'GENFEEDAI_MICROSERVICES_MCP_URL',
] as const;

/** Path component of the MCP endpoint on every deployment. */
export const MCP_RESOURCE_PATH = '/mcp';

function deriveMcpVariantResource(
  standardResource: string,
  variant: 'admin' | 'chatgpt' | 'claude',
): string {
  const url = new URL(standardResource);
  url.search = '';
  url.hash = '';
  url.pathname = url.pathname.replace(MCP_PATH_SUFFIX_PATTERN, '/mcp');
  return `${deriveMcpResourceIdentifier(url.toString())}/${variant}`;
}

export function deriveClaudeMcpResourceIdentifier(
  standardResource: string,
): string {
  return deriveMcpVariantResource(standardResource, 'claude');
}

/** The staff endpoint: admin tools, served only to `@genfeed.ai` owners and admins. */
export function deriveAdminMcpResourceIdentifier(
  standardResource: string,
): string {
  return deriveMcpVariantResource(standardResource, 'admin');
}

/**
 * The endpoint for ChatGPT and Codex: the standard grant and permissions, with
 * one tool per operation instead of the merged tools.
 */
export function deriveChatGptMcpResourceIdentifier(
  standardResource: string,
): string {
  return deriveMcpVariantResource(standardResource, 'chatgpt');
}

/** The protected-resource identifier an MCP route serves, from the standard one. */
export function deriveMcpResourceIdentifierForEndpoint(
  standardResource: string,
  endpoint: 'standard' | 'claude' | 'admin' | 'chatgpt',
): string {
  return endpoint === 'standard'
    ? standardResource
    : deriveMcpVariantResource(standardResource, endpoint);
}

export function resolveMcpAccessModeForResource(
  resource: string,
): 'standard' | 'claude' | 'admin' {
  try {
    const { pathname } = new URL(resource);
    if (pathname.endsWith('/mcp/claude')) {
      return 'claude';
    }
    return pathname.endsWith('/mcp/admin') ? 'admin' : 'standard';
  } catch {
    return 'claude';
  }
}

/**
 * Scopes only the standard endpoint grants, on top of the `mcp` preset. The API
 * still checks each one against the live role: owner or admin for the writes,
 * and owner, admin or analytics for `ads:read`.
 */
export const MCP_STANDARD_OPT_IN_SCOPES: readonly string[] = [
  ApiKeyScope.BRAND_KIT_WRITE,
  ApiKeyScope.ORGANIZATION_SETTINGS_WRITE,
  ApiKeyScope.BRAND_SETTINGS_WRITE,
  ApiKeyScope.ADS_READ,
  ApiKeyScope.POSTS_READ,
  ApiKeyScope.CREDENTIALS_READ,
  ...MCP_MODULE_SCOPES,
];

export function getMcpSupportedScopes(
  mode: 'standard' | 'claude' | 'admin',
): string[] {
  if (mode === 'claude') return [...MCP_CLAUDE_SCOPE_CEILING];
  return mode === 'standard'
    ? [...API_KEY_SCOPE_PRESETS.mcp, ...MCP_STANDARD_OPT_IN_SCOPES]
    : [...API_KEY_SCOPE_PRESETS.mcp];
}

/** Well-known path for RFC 9728 protected-resource metadata. */
export const OAUTH_PROTECTED_RESOURCE_WELL_KNOWN_PATH =
  '/.well-known/oauth-protected-resource';

export class McpResourceConfigurationError extends Error {
  readonly sourceKey: string | null;

  constructor(sourceKey: string | null, reason: string) {
    const origin = sourceKey ?? 'the MCP URL fallback';
    super(`Invalid MCP resource URL from ${origin}: ${reason}`);
    this.name = 'McpResourceConfigurationError';
    this.sourceKey = sourceKey;
  }
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') {
    end -= 1;
  }
  return value.slice(0, end);
}

/**
 * Derive the canonical protected-resource identifier from one configured
 * URL. Accepts the URL with or without a trailing `/mcp` path and with or
 * without a trailing slash; every spelling yields the same identifier.
 *
 * - `https://mcp.genfeed.ai` → `https://mcp.genfeed.ai/mcp`
 * - `https://mcp.genfeed.ai/` → `https://mcp.genfeed.ai/mcp`
 * - `https://mcp.genfeed.ai/mcp` → `https://mcp.genfeed.ai/mcp`
 * - `https://mcp.genfeed.ai/mcp/` → `https://mcp.genfeed.ai/mcp`
 *
 * Query strings and fragments are never part of a resource identifier
 * (RFC 8707 §2) and are rejected so a `?toolsets=` endpoint override cannot
 * silently become a different resource than the one the API enforces.
 */
export function deriveMcpResourceIdentifier(
  configuredUrl: string,
  sourceKey: string | null = null,
): string {
  let parsed: URL;
  try {
    parsed = new URL(configuredUrl);
  } catch {
    throw new McpResourceConfigurationError(sourceKey, 'not an absolute URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new McpResourceConfigurationError(
      sourceKey,
      'protocol must be http or https',
    );
  }
  if (parsed.search || parsed.hash) {
    throw new McpResourceConfigurationError(
      sourceKey,
      'query strings and fragments are not allowed in a resource identifier',
    );
  }

  const path = trimTrailingSlashes(parsed.pathname);
  const resourcePath =
    path === MCP_RESOURCE_PATH || path.endsWith(MCP_RESOURCE_PATH)
      ? path
      : `${path}${MCP_RESOURCE_PATH}`;

  return `${parsed.origin}${resourcePath}`;
}

/**
 * Resolve the identifier from an environment reader. The first configured
 * key in `MCP_RESOURCE_URL_ENV_KEYS` wins; a configured but invalid value is
 * an error naming that key (deployments fail at startup, not at a user's
 * token exchange). The fallback is only used when no key is set.
 */
export function resolveMcpResourceIdentifier(
  readEnv: (key: string) => string | undefined,
  fallback: string,
): McpResourceIdentifierResolution {
  for (const key of MCP_RESOURCE_URL_ENV_KEYS) {
    const value = readEnv(key);
    if (typeof value === 'string' && value.trim().length > 0) {
      return {
        identifier: deriveMcpResourceIdentifier(value.trim(), key),
        sourceKey: key,
      };
    }
  }
  return {
    identifier: deriveMcpResourceIdentifier(fallback, null),
    sourceKey: null,
  };
}

/**
 * RFC 9728 §3: metadata for a resource whose identifier carries a path
 * component is served at the well-known path suffixed with that path
 * (`/.well-known/oauth-protected-resource/mcp`). The bare path remains
 * served for clients that ignore §3.
 */
export function buildProtectedResourceMetadataPaths(
  resourceIdentifier: string,
): string[] {
  const { pathname } = new URL(resourceIdentifier);
  const suffix = trimTrailingSlashes(pathname);
  if (!suffix || suffix === '/') {
    return [OAUTH_PROTECTED_RESOURCE_WELL_KNOWN_PATH];
  }
  return [
    OAUTH_PROTECTED_RESOURCE_WELL_KNOWN_PATH,
    `${OAUTH_PROTECTED_RESOURCE_WELL_KNOWN_PATH}${suffix}`,
  ];
}
