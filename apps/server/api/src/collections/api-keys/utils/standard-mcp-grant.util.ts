import { ActionOrigin } from '@genfeedai/contracts';
import {
  MCP_MODULE_SCOPES,
  MCP_OAUTH_SESSION_KIND,
} from '@genfeedai/contracts/constants';
import { resolveMcpAccessModeForResource } from '@genfeedai/helpers/integrations/mcp-resource.helper';

const MODULE_SCOPES: ReadonlySet<string> = new Set(MCP_MODULE_SCOPES);

/**
 * True only for a key issued by the MCP consent flow for the standard
 * endpoint. The origin comes from the issuing server code, never from the
 * request, so a caller cannot claim it through metadata.
 */
export function isStandardMcpGrant(
  metadata: Record<string, unknown> | undefined,
  trustedOrigin: ActionOrigin | undefined,
): boolean {
  return (
    trustedOrigin === ActionOrigin.MCP &&
    metadata?.kind === MCP_OAUTH_SESSION_KIND &&
    metadata.mcpAccessMode === 'standard' &&
    typeof metadata.resource === 'string' &&
    resolveMcpAccessModeForResource(metadata.resource) === 'standard'
  );
}

/** Drops the connector-only scopes, which a standard MCP grant may hold. */
export function withoutModuleScopes(scopes: readonly string[]): string[] {
  return scopes.filter((scope) => !MODULE_SCOPES.has(scope));
}
