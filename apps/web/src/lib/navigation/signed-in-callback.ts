import { resolveAuthContinuation } from '@genfeedai/auth-client/callback';
import {
  AGENT_LOCAL_TURN_ID_PATTERN,
  isConversationPathname,
} from '@genfeedai/contracts/constants';
import type { NextRequest } from 'next/server';

/**
 * Product continuation from `callbackUrl` / `return_to` / `redirect_url`.
 * Absolute web URLs, runtime paths, and auth-loop routes are rejected by the
 * shared resolver.
 */
export function getSafeSignedInCallbackPath(req: NextRequest): string | null {
  const raw =
    req.nextUrl.searchParams.get('callbackUrl') ||
    req.nextUrl.searchParams.get('return_to') ||
    req.nextUrl.searchParams.get('redirect_url');

  if (!raw) {
    return null;
  }

  const continuation = resolveAuthContinuation(raw);
  return continuation?.startsWith('/') && continuation !== '/'
    ? continuation
    : null;
}

// A signed-in member can deliberately open the standard sign-in chooser or
// one of its methods. The callback only selects a prompt, never a decision.
export function isPermissionSignIn(req: NextRequest): boolean {
  const callback = getSafeSignedInCallbackPath(req);
  if (!callback) return false;
  const url = new URL(callback, req.url);
  return (
    isConversationPathname(url.pathname) &&
    AGENT_LOCAL_TURN_ID_PATTERN.test(
      url.searchParams.get('permissionRequest') ?? '',
    )
  );
}
