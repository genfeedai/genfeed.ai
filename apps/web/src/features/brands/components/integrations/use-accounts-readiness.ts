import type { AccountPublishingContext } from '@genfeedai/contracts/interfaces';
import type { BrandDetailSocialConnection } from '@genfeedai/props/pages/brand-detail.props';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import type { AccountsReadiness } from '@props/pages/brand-integrations.props';
import { logger } from '@services/core/logger.service';
import { CredentialsService } from '@services/organization/credentials.service';
import { useMemo } from 'react';
import { getAccountConnectionStatus } from './account-connection-status.util';

function accountsReadinessQueryKey(
  brandId: string,
  credentialIds: readonly string[],
) {
  return ['publishing-readiness', 'by-brand', brandId, credentialIds] as const;
}

/**
 * Whether each connected account can publish. A login that only reads ads never
 * does, so it is not checked. It reads through React Query, so
 * coming back to the page paints the last answer at once and re-checks it in
 * the background; a failed re-check keeps what is on screen.
 */
export function useAccountsReadiness(
  brandId: string,
  connections: readonly BrandDetailSocialConnection[],
): AccountsReadiness {
  const credentialIds = useMemo(
    () =>
      connections
        .filter(
          (connection) =>
            connection.isConnected &&
            getAccountConnectionStatus(connection) !== 'adsOnly',
        )
        .map((connection) => connection.credentialId),
    [connections],
  );
  const { data, error } = useAuthedQuery<CredentialsService, AccountsReadiness>(
    {
      enabled: Boolean(brandId) && credentialIds.length > 0,
      queryFn: async (service, signal) => {
        const results = await Promise.allSettled(
          credentialIds.map((credentialId) =>
            service.getPublishingContext(credentialId, 'post', signal),
          ),
        );
        const contexts: Record<string, AccountPublishingContext> = {};
        const failedCredentialIds: string[] = [];
        results.forEach((result, index) => {
          if (result.status === 'fulfilled' && result.value?.account?.id) {
            contexts[credentialIds[index]] = result.value;
            return;
          }
          failedCredentialIds.push(credentialIds[index]);
          if (result.status === 'rejected' && !signal.aborted) {
            logger.error('Failed to load publishing readiness', result.reason);
          }
        });
        return { contexts, failedCredentialIds };
      },
      queryKey: accountsReadinessQueryKey(brandId, credentialIds),
      service: (token: string) => CredentialsService.getInstance(token),
    },
  );

  return (
    data ?? { contexts: {}, failedCredentialIds: error ? credentialIds : [] }
  );
}
