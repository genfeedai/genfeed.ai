import { useBrand } from '@contexts/user/brand-context/brand-context';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { WorkflowExecutionsService } from '@services/automation/workflow-executions.service';
import { NotificationsService } from '@services/core/notifications.service';
import { isVisibleCredentialRow } from '@ui/modals/brands/brand/ModalBrand.types';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import BrandPerformanceOverview from '@/features/home/brand-performance-overview';
import type { OperationalHomeSectionsProps } from '@/features/home/props/operational-home-sections.props';
import { useIsSuperAdmin } from '@/hooks/auth/use-is-super-admin/use-is-super-admin';
import { useOverviewBootstrap } from '@/hooks/data/overview/use-overview-bootstrap';
import { useWorkflowExecutions } from '@/hooks/data/workflow-executions/use-workflow-executions';
import AttentionQueue from './attention-queue';

export default function OperationalHomeSections({
  brandSlug: requestedBrandSlug,
  orgSlug,
}: OperationalHomeSectionsProps) {
  const translate = useTranslations('common');
  const {
    organizationId,
    credentials,
    credentialsError,
    credentialsLoading,
    refreshBrands,
    selectedBrand,
  } = useBrand();
  // Undefined on the org-level home, where no brand is selected in the URL.
  const { brandId: collectionBrandId } = useCollectionScope();
  const brandId = requestedBrandSlug ? collectionBrandId : undefined;
  const brandSlug = brandId ? requestedBrandSlug : undefined;
  const { isError, isLoading, refresh, reviewInbox } = useOverviewBootstrap({
    brandId: collectionBrandId,
  });
  const {
    executions,
    isLoading: isWorkflowExecutionsLoading,
    refresh: refreshExecutions,
    isError: isWorkflowExecutionsError,
  } = useWorkflowExecutions(
    { brandId, limit: 20, sort: '-createdAt' },
    { organizationId, enabled: Boolean(brandId) },
  );
  const areExecutionsLoading = Boolean(brandId) && isWorkflowExecutionsLoading;
  const notifications = useMemo(() => NotificationsService.getInstance(), []);
  const isSuperAdmin = useIsSuperAdmin();
  const getExecutionsService = useAuthedService((token: string) =>
    WorkflowExecutionsService.getInstance(token),
  );
  const handleResolve = async (ids: string[]) => {
    try {
      const service = await getExecutionsService();
      const results = await Promise.allSettled(
        ids.map((id) => service.setAdminFailureResolved(id, true)),
      );
      const failed = results.filter((result) => result.status === 'rejected');
      if (failed.length < ids.length) {
        await refreshExecutions();
      }
      if (failed.length > 0) {
        throw new Error('Some runs were not marked as resolved');
      }
    } catch {
      notifications.error(translate('home.approvals.resolveError'));
    }
  };
  const failedExecutions = executions.filter(
    (execution) =>
      execution.status === WorkflowExecutionStatus.FAILED &&
      !execution.failureResolvedAt,
  );
  // Abandoned OAuth attempts (no identity, never connected) are not accounts;
  // the integrations page hides them and so must every home surface.
  const accountCredentials = useMemo(
    () =>
      credentials.filter(
        (credential) =>
          credential.brandId === brandId && isVisibleCredentialRow(credential),
      ),
    [brandId, credentials],
  );
  const refreshOperationalState = useCallback(async () => {
    await Promise.all([refresh(), refreshExecutions(), refreshBrands()]);
  }, [refresh, refreshExecutions, refreshBrands]);
  return (
    <div
      className="flex flex-col gap-6"
      data-testid="operational-home-sections"
    >
      <AttentionQueue
        brandSlug={brandSlug}
        credentials={accountCredentials}
        failedExecutions={failedExecutions}
        isError={
          isError || isWorkflowExecutionsError || Boolean(credentialsError)
        }
        isLoading={isLoading || areExecutionsLoading || credentialsLoading}
        key={brandId}
        onResolve={isSuperAdmin ? handleResolve : undefined}
        onRetry={refreshOperationalState}
        orgSlug={orgSlug}
        reviewInbox={reviewInbox}
      />

      {brandId && brandSlug ? (
        <BrandPerformanceOverview
          brandId={brandId}
          brandLabel={selectedBrand?.label ?? brandSlug}
          brandSlug={brandSlug}
          credentials={accountCredentials}
          isCredentialsReady={!credentialsLoading && !credentialsError}
          key={`performance-${brandId}`}
          organizationId={organizationId}
          orgSlug={orgSlug}
        />
      ) : null}
    </div>
  );
}
