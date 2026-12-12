'use client';

import {
  type OAuthConnectReadinessKey,
  type ResolvedOAuthConnectPlatform,
  resolveOAuthConnectPlatformCatalog,
  resolveOAuthServicePath,
} from '@genfeedai/helpers/oauth/oauth-connect-platforms';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  type OAuthConnectReadinessResponse,
  ServicesService,
} from '@services/external/services.service';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

const OAUTH_CONNECT_READINESS_QUERY_KEY = 'oauth-connect-readiness';

/**
 * Resolve the shared OAuth catalog against live server readiness. A missing,
 * loading, or failed capability response is deliberately treated as unknown.
 */
export function useOAuthConnectPlatforms(): ResolvedOAuthConnectPlatform[] {
  const { isLoaded, isSignedIn, userId } = useAuthIdentity();
  const enabled = isLoaded && isSignedIn;
  const threadsReadiness = useReadiness('threads', userId, enabled);
  const googleBusinessReadiness = useReadiness(
    'google_business',
    userId,
    enabled,
  );
  const searchReadiness = useReadiness(
    'google_search_console',
    userId,
    enabled,
  );

  return useMemo(
    () =>
      resolveOAuthConnectPlatformCatalog({
        google_business: googleBusinessReadiness,
        google_search_console: searchReadiness,
        threads: threadsReadiness,
      }),
    [googleBusinessReadiness, searchReadiness, threadsReadiness],
  );
}

function useReadiness(
  key: OAuthConnectReadinessKey,
  userId: string | null | undefined,
  enabled: boolean,
) {
  const getService = useAuthedService(
    (token: string) => new ServicesService(resolveOAuthServicePath(key), token),
  );
  const { data, error } = useQuery({
    enabled,
    queryKey: [OAUTH_CONNECT_READINESS_QUERY_KEY, key, userId ?? 'anonymous'],
    queryFn: async () => (await getService()).getConnectReadiness(),
    retry: false,
  });
  return toReadiness(data, error);
}
function toReadiness(
  data: OAuthConnectReadinessResponse | undefined,
  error: unknown,
): 'available' | 'unavailable' | 'unknown' {
  return !error &&
    (data?.status === 'available' || data?.status === 'unavailable')
    ? data.status
    : 'unknown';
}
