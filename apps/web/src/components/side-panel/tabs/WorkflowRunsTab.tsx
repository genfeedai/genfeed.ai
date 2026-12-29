'use client';

import RunHistoryList from '@app/(protected)/[orgSlug]/[brandSlug]/automation/runs/RunHistoryList';
import { AppAutomationCatalogBoundary } from '@app-i18n/AppGlobalModalIntlBoundary';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useTranslations } from 'next-intl';
import { useWorkflowExecutions } from '@/hooks/data/workflow-executions/use-workflow-executions';
import SidePanelList from '../SidePanelList';

const RUN_LIMIT = 20;

/** The brand's newest workflow runs; a run opens on its own page. */
export default function WorkflowRunsTab() {
  const translate = useTranslations('common.sidePanel');
  const { href } = useOrgUrl();
  const { brandId, organizationId } = useBrand();
  const { executions, isError, isPending, refresh } = useWorkflowExecutions(
    { brandId, limit: RUN_LIMIT, page: 1, sort: 'createdAt: -1' },
    { enabled: Boolean(brandId), organizationId },
  );

  return (
    <SidePanelList
      emptyTitle={translate('empty.workflow-runs')}
      isEmpty={executions.length === 0}
      isError={isError && executions.length === 0}
      isLoading={isPending}
      onRetry={() => void refresh()}
      viewAll={{
        href: href(APP_ROUTES.AUTOMATION.RUNS),
        label: translate('viewAll.runs'),
      }}
    >
      <AppAutomationCatalogBoundary>
        <RunHistoryList executions={executions} isCompact isLoading={false} />
      </AppAutomationCatalogBoundary>
    </SidePanelList>
  );
}
