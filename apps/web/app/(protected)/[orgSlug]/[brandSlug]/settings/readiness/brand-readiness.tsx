'use client';

import type {
  AccountPublishingContext,
  ICredential,
} from '@genfeedai/contracts/interfaces';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { ClipboardService } from '@services/core/clipboard.service';
import { logger } from '@services/core/logger.service';
import { CredentialsService } from '@services/organization/credentials.service';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import AppTable from '@ui/display/table/Table';
import Container from '@ui/layout/container/Container';
import { Alert } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Copy, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo } from 'react';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';
import {
  buildPublishingReadinessSummary,
  describeNextStep,
  formatCheckStatus,
  formatReadinessState,
  getReadinessBadgeVariant,
  READINESS_CHECKS,
} from './publishing-readiness.util';

/** Publishing readiness of a brand's connected accounts. */
interface PublishingReadinessSnapshot {
  contexts: AccountPublishingContext[];
  /** Connected accounts whose readiness could not be read. */
  failedCredentialIds: string[];
}

interface ReadinessRow {
  context: AccountPublishingContext | undefined;
  credential: ICredential;
  hasFailed: boolean;
}

const EMPTY_READINESS: PublishingReadinessSnapshot = {
  contexts: [],
  failedCredentialIds: [],
};

function publishingReadinessQueryKey(
  brandId: string,
  credentialIds: readonly string[],
) {
  return ['publishing-readiness', 'by-brand', brandId, credentialIds] as const;
}

/**
 * Whether each connected account can publish, as a table: its state, the
 * checks behind it and what to do next. A row's action copies its diagnostics.
 */
export default function BrandReadiness() {
  const t = useTranslations('pages.brandPublishingSettings.readiness');
  const clipboardService = ClipboardService.getInstance();
  const {
    brand,
    brandId,
    hasBrandId,
    isLoading: isBrandLoading,
  } = useBrandDetail();

  const connectedCredentials = useMemo(
    () =>
      (brand?.credentials ?? []).filter(
        (credential) => credential.isConnected && credential.id,
      ),
    [brand?.credentials],
  );
  const connectedCredentialIds = useMemo(
    () => connectedCredentials.map((credential) => credential.id),
    [connectedCredentials],
  );

  // Readiness reads through React Query, so coming back to the page paints
  // the last readiness at once and re-checks it in the background.
  const readinessQuery = useAuthedQuery<
    CredentialsService,
    PublishingReadinessSnapshot
  >({
    enabled: Boolean(brandId) && connectedCredentialIds.length > 0,
    queryFn: async (service, signal) => {
      const results = await Promise.allSettled(
        connectedCredentialIds.map((credentialId) =>
          service.getPublishingContext(credentialId, 'post', signal),
        ),
      );
      return {
        contexts: results.flatMap((result) =>
          result.status === 'fulfilled' && result.value?.account?.id
            ? [result.value]
            : [],
        ),
        failedCredentialIds: results.flatMap((result, index) =>
          result.status === 'fulfilled' && result.value?.account?.id
            ? []
            : [connectedCredentialIds[index]],
        ),
      };
    },
    queryKey: publishingReadinessQueryKey(brandId, connectedCredentialIds),
    service: (token: string) => CredentialsService.getInstance(token),
  });
  const { error: readinessError } = readinessQuery;
  const hasReadiness = readinessQuery.data !== undefined;
  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (readinessError && !hasReadiness) {
      logger.error('Failed to load publishing readiness', readinessError);
    }
  }, [hasReadiness, readinessError]);
  // A failed background re-check keeps the readiness on screen.
  const readiness =
    readinessQuery.data ??
    (readinessError
      ? { contexts: [], failedCredentialIds: connectedCredentialIds }
      : EMPTY_READINESS);

  const rows = useMemo<ReadinessRow[]>(
    () =>
      connectedCredentials.map((credential) => ({
        context: readiness.contexts.find(
          (candidate) => candidate.account?.id === credential.id,
        ),
        credential,
        hasFailed: readiness.failedCredentialIds.includes(credential.id),
      })),
    [connectedCredentials, readiness.contexts, readiness.failedCredentialIds],
  );

  const handleCopy = useCallback(
    (row: ReadinessRow) => {
      if (row.context) {
        void clipboardService.copyToClipboard(
          buildPublishingReadinessSummary(row.context),
        );
      }
    },
    [clipboardService],
  );

  const isChecking = readinessQuery.isLoading;

  const columns = useMemo(
    () => [
      {
        header: t('accountColumn'),
        key: 'account',
        render: (row: ReadinessRow) => (
          <ConnectedAccount
            account={{
              ...toConnectedAccount(row.credential),
              name:
                row.context?.account.label ||
                toConnectedAccount(row.credential).name,
            }}
            layout="stacked"
            size="xs"
          />
        ),
      },
      {
        header: t('stateColumn'),
        key: 'state',
        render: (row: ReadinessRow) => {
          if (row.context) {
            return (
              <Badge
                variant={getReadinessBadgeVariant(row.context.readiness.state)}
              >
                {formatReadinessState(row.context.readiness.state)}
              </Badge>
            );
          }
          return (
            <Badge variant={row.hasFailed ? 'destructive' : 'outline'}>
              {row.hasFailed
                ? t('unavailable')
                : isChecking
                  ? t('checking')
                  : t('unknown')}
            </Badge>
          );
        },
      },
      ...READINESS_CHECKS.map(([key, header]) => ({
        header,
        key,
        render: (row: ReadinessRow) => (
          <span className="text-sm">
            {row.context ? formatCheckStatus(row.context.readiness[key]) : '-'}
          </span>
        ),
      })),
      {
        header: t('nextStepColumn'),
        key: 'nextStep',
        render: (row: ReadinessRow) => {
          if (!row.context) {
            return (
              <span className="text-sm text-destructive">
                {row.hasFailed ? t('couldNotBeLoaded') : ''}
              </span>
            );
          }
          return (
            <span className="text-sm text-muted-foreground">
              {describeNextStep(row.context) || t('readyToPublish')}
            </span>
          );
        },
      },
    ],
    [isChecking, t],
  );

  const actions = useMemo(
    () => [
      {
        icon: <Copy aria-hidden="true" />,
        isVisible: (row: ReadinessRow) => Boolean(row.context),
        onClick: handleCopy,
        tooltip: t('copyDiagnostics'),
      },
    ],
    [handleCopy, t],
  );

  if (!hasBrandId) {
    return (
      <Container>
        <Alert variant="destructive">{t('invalidBrandId')}</Alert>
      </Container>
    );
  }

  const isBrandMissing = !isBrandLoading && !brand;

  return (
    <Container fullWidth icon={ShieldCheck} label={t('title')}>
      {isBrandMissing ? (
        <Alert variant="destructive">{t('brandNotFound')}</Alert>
      ) : (
        <AppTable<ReadinessRow>
          actions={actions}
          ariaLabel={t('title')}
          columns={columns}
          empty={{
            description: t('noConnectedAccountsDescription'),
            icon: ShieldCheck,
            title: t('noConnectedAccounts'),
          }}
          getRowKey={(row) => row.credential.id}
          isLoading={isBrandLoading}
          items={rows}
        />
      )}
    </Container>
  );
}
