import type {
  DirectMessageCapability,
  DirectMessageCapabilityInput,
} from '@genfeedai/contracts/interfaces';

/**
 * Judges a stored grant against the scopes a feature needs, the same way
 * `resolvePermissionScopeReadiness` judges publish scopes: a grant captured
 * before scope storage shipped stays `unknown` instead of guessing.
 */
export function resolveScopeCapability(
  requiredScopes: readonly string[] | undefined,
  grant: Pick<
    DirectMessageCapabilityInput,
    'grantedScopes' | 'grantedScopesCapturedAt'
  >,
): DirectMessageCapability | undefined {
  if (!requiredScopes) {
    return undefined;
  }

  if (grant.grantedScopesCapturedAt == null) {
    return 'unknown';
  }

  const granted = new Set(grant.grantedScopes ?? []);
  return requiredScopes.every((scope) => granted.has(scope))
    ? 'ok'
    : 'reconnect';
}
