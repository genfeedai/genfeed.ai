import 'server-only';

import {
  type BetterAuthServerTokenFailure,
  getBetterAuthServerToken,
  isTransientBetterAuthTokenFailure,
} from '@genfeedai/auth-client/server';
import { isDesktopClient } from '@genfeedai/config/deployment';
import type { ProtectedBootstrapData } from '@props/layout/protected-bootstrap.props';
import { AuthService } from '@services/auth/auth.service';
import { logger } from '@services/core/logger.service';
import { PublicService } from '@services/external/public.service';
import { cookies } from 'next/headers';
import { cache } from 'react';
import {
  resolveServerAdminAccessFromToken,
  resolveServerSuperAdmin,
  type ServerAdminAccess,
} from './admin-ip-access.server';
import { isDesktopServerRequest } from './desktop-request.server';
import { getRequestDeployment } from './request-deployment.server';

/**
 * Isolated Playwright builds only. Matches `isPlaywrightBypassRequest` in
 * `proxy.ts`: trusted env signal AND `__playwright_test=true`. The cookie
 * alone is not authorization.
 */
export const isProtectedBootstrapBypassed = cache(
  async (): Promise<boolean> => {
    const isPlaywrightTestBuild =
      process.env.NEXT_PUBLIC_PLAYWRIGHT_TEST === 'true' ||
      process.env.PLAYWRIGHT_TEST === 'true';

    if (!isPlaywrightTestBuild) {
      return false;
    }

    const cookieStore = await cookies();
    const hasPlaywrightBypassCookie =
      cookieStore.get('__playwright_test')?.value === 'true';

    return hasPlaywrightBypassCookie;
  },
);

/**
 * Isolated Playwright builds only: lets a spec visit `/admin` as a signed-in
 * visitor who is not a superadmin, since the bypass above otherwise treats
 * every test session as one. Same trust rule as the bypass: test build AND cookie.
 */
export const isPlaywrightAdminDenied = cache(async (): Promise<boolean> => {
  if (!(await isProtectedBootstrapBypassed())) {
    return false;
  }

  const cookieStore = await cookies();
  return cookieStore.get('__playwright_admin_denied')?.value === 'true';
});

/**
 * The isolated build's stand-in for a super admin outside `ADMIN_ALLOWED_IPS`,
 * so the allowlist notice can be exercised without a real network.
 */
export const isPlaywrightAdminIpDenied = cache(async (): Promise<boolean> => {
  if (!(await isProtectedBootstrapBypassed())) {
    return false;
  }

  const cookieStore = await cookies();
  return cookieStore.get('__playwright_admin_ip_denied')?.value === 'true';
});

/**
 * A 401/403 is a signed-out visitor, a prerender that ended first cut its own
 * fetch off, and a suspended instance had no visitor left waiting; anything
 * else is a fault. Only the attempt that ends the exchange is its outcome: a
 * retried one stays in the logs and reaches Sentry only when the retry fails
 * too.
 */
export function isReportableTokenExchangeFailure(
  failure: BetterAuthServerTokenFailure,
): boolean {
  return (
    failure.isFinal &&
    failure.reason !== 'prerender-ended' &&
    failure.reason !== 'suspended' &&
    (failure.reason !== 'http' || (failure.status ?? 0) >= 429)
  );
}

type TokenExchangeLogContext = BetterAuthServerTokenFailure & {
  fingerprint: string[];
  reportToSentry: boolean;
  tags: Record<string, string>;
};

/**
 * One Sentry issue per cause: the reason plus the HTTP status or system error
 * code. Without it every failed exchange lands in one warning titled by its
 * message, and a 429 from the rate limiter reads the same as a reset socket.
 * Carries no cookie or token (`BetterAuthServerTokenFailure` holds neither).
 */
export function toTokenExchangeLogContext(
  failure: BetterAuthServerTokenFailure,
): TokenExchangeLogContext {
  const cause = String(failure.status ?? failure.code ?? 'none');

  return {
    ...failure,
    fingerprint: ['better-auth-token-exchange', failure.reason, cause],
    reportToSentry: isReportableTokenExchangeFailure(failure),
    tags: {
      auth_token_cause: cause,
      auth_token_reason: failure.reason,
    },
  };
}

interface ServerTokenExchange {
  /** The exchange ended on a network error or 5xx, not on a refused session. */
  hasTransientFailure: boolean;
  token: string;
}

const exchangeServerAuthToken = cache(
  async (): Promise<ServerTokenExchange> => {
    if (await isProtectedBootstrapBypassed()) {
      return { hasTransientFailure: false, token: '' };
    }

    let hasTransientFailure = false;

    try {
      const cookieStore = await cookies();
      const cookieHeader = cookieStore
        .getAll()
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join('; ');

      // A missing token renders the visitor without admin or bootstrap until the
      // next load (#8556), so every failed exchange says why.
      const token = await getBetterAuthServerToken(cookieHeader, {
        onFailure: (failure) => {
          hasTransientFailure =
            failure.isFinal && isTransientBetterAuthTokenFailure(failure);
          logger.warn(
            'Better Auth token exchange failed',
            toTokenExchangeLogContext(failure),
          );
        },
      });

      return { hasTransientFailure, token: token ?? '' };
    } catch (error) {
      logger.warn('Better Auth token unavailable during protected bootstrap', {
        error,
        reportToSentry: false,
      });
      return { hasTransientFailure, token: '' };
    }
  },
);

export async function getServerAuthToken(): Promise<string> {
  return (await exchangeServerAuthToken()).token;
}

export async function hasUsableServerAuthToken(
  token: string,
): Promise<boolean> {
  return Boolean(token) || (await getRequestDeployment()) === 'self-hosted';
}

function shouldSkipCloudBootstrap(
  token: string,
  isDesktopSurface = isDesktopClient(),
): boolean {
  return isDesktopSurface && !token;
}

export const loadProtectedBootstrap = cache(
  async (): Promise<ProtectedBootstrapData | null> => {
    if (await isProtectedBootstrapBypassed()) {
      return null;
    }

    const token = await getServerAuthToken();

    if (shouldSkipCloudBootstrap(token, await isDesktopServerRequest())) {
      return null;
    }

    if (!(await hasUsableServerAuthToken(token))) {
      return null;
    }

    const authService = AuthService.getInstance(token);
    const [bootstrap, platformFlags] = await Promise.all([
      authService.getBootstrap().catch((error) => {
        logger.error('Failed to load protected bootstrap payload', error);
        return null;
      }),
      PublicService.getInstance()
        .getPlatformFlags()
        .catch((error: unknown) => {
          logger.warn('Failed to load platform flags for the shell', {
            error,
            reportToSentry: false,
          });
          return null;
        }),
    ]);

    if (!bootstrap) {
      return null;
    }

    const isSuperAdmin = await resolveServerSuperAdmin(
      bootstrap.access,
      bootstrap.currentUser,
    );

    return {
      accessState: { ...bootstrap.access, isSuperAdmin },
      brandId: bootstrap.access.brandId ?? '',
      brands: bootstrap.brands ?? [],
      currentUser: bootstrap.currentUser,
      fleetCapabilities: bootstrap.fleetCapabilities,
      organizationId: bootstrap.access.organizationId ?? '',
      platformFlags,
      settings: bootstrap.settings,
      streak: bootstrap.streak,
    };
  },
);

/**
 * {@link ServerAdminAccess}, or `unverified` when the token exchange failed in
 * transit, so nothing is known about the session and admin stays closed.
 */
type LoadedServerAdminAccess = ServerAdminAccess | { status: 'unverified' };

/**
 * The admin-subtree gate. Reads the `isSuperAdmin` claim off the server token
 * instead of loading the whole bootstrap payload, so entering `/admin` costs
 * one token exchange rather than a token exchange, the bootstrap and the
 * platform flags in sequence.
 *
 * A failed exchange is not a refusal: a super admin whose token request timed
 * out is `unverified`, so the layout can ask again instead of sending them away.
 */
export const loadServerAdminAccess = cache(
  async (): Promise<LoadedServerAdminAccess> => {
    const { hasTransientFailure, token } = await exchangeServerAuthToken();

    const canResolveAccess =
      !shouldSkipCloudBootstrap(token, await isDesktopServerRequest()) &&
      (await hasUsableServerAuthToken(token));
    const access: ServerAdminAccess = canResolveAccess
      ? await resolveServerAdminAccessFromToken(token)
      : { status: 'not-admin' };

    return access.status === 'not-admin' && hasTransientFailure
      ? { status: 'unverified' }
      : access;
  },
);
