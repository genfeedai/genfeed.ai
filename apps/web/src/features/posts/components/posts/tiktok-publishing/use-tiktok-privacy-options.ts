import type { TikTokPublishingCapabilities } from '@genfeedai/contracts/api-types/contracts';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { viewerKeyPart } from '@genfeedai/hooks/auth/use-authed-query/use-authed-query';
import { skipToken, useQuery } from '@tanstack/react-query';

export function tiktokCapabilitiesQueryKey(
  credentialId: string | null | undefined,
  userId: string | null | undefined,
  orgId: string | null | undefined,
) {
  return [
    'tiktok-publishing-capabilities',
    credentialId || null,
    viewerKeyPart(userId, orgId),
  ] as const;
}

/**
 * The privacy levels the TikTok form on this page was given for the account,
 * or null while it has no answer. It only reads the form's answer and never
 * asks TikTok itself.
 */
export function useTikTokPrivacyOptions(
  credentialId: string | null | undefined,
): string[] | null {
  const { orgId, userId } = useAuthIdentity();
  const { data, isFetching } = useQuery<TikTokPublishingCapabilities>({
    gcTime: 0,
    queryFn: skipToken,
    queryKey: tiktokCapabilitiesQueryKey(credentialId, userId, orgId),
  });
  return isFetching ? null : (data?.privacyLevelOptions ?? null);
}
