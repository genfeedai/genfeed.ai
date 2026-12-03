import {
  getMcpSupportedScopes,
  resolveMcpAccessModeForResource,
} from '@genfeedai/helpers/integrations/mcp-resource.helper';

const WHITESPACE_RUN_PATTERN = /\s+/;

/**
 * The scopes an MCP grant for `resource` may carry: the same list the
 * resource advertises as supported. Claude connector resources stay under a
 * narrower ceiling, and only the standard resource carries `brand-kit:write`,
 * so a client that asks for it, or for no scope at all, can edit the Brand Kit
 * and one that asks for read scopes only cannot.
 */
function resolveMcpScopeCeiling(resource: string): readonly string[] {
  return getMcpSupportedScopes(resolveMcpAccessModeForResource(resource));
}

/**
 * The requested scopes that fit under the resource's ceiling, or an empty
 * list when none do. No request means the whole ceiling. Callers decide the
 * error: the consent flow answers `invalid_scope` for an empty result.
 */
export function clampMcpScopes(
  scope: string | undefined,
  resource: string,
): string[] {
  const ceiling = resolveMcpScopeCeiling(resource);
  const requested = scope
    ? Array.from(new Set(scope.split(WHITESPACE_RUN_PATTERN).filter(Boolean)))
    : [...ceiling];
  return requested.filter((candidate) => ceiling.includes(candidate));
}
