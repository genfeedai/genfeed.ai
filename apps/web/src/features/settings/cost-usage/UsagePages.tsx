'use client';

import type { ReactElement } from 'react';
import UsageGenerationsPage from '@/features/settings/cost-usage/UsageGenerationsPage';
import UsageOverviewPage from '@/features/settings/cost-usage/UsageOverviewPage';
import type { UsagePageProps } from '@/features/settings/cost-usage/use-usage-report';
import WorkflowRunsPage from '@/features/settings/cost-usage/WorkflowRunsPage';

interface UsagePagesProps extends UsagePageProps {
  /** The page inside Usage; its overview without one. */
  subpage?: string;
}

/** The Usage pages of an organization, or of one brand with `lockedBrandId`. */
export default function UsagePages({
  lockedBrandId,
  subpage,
}: UsagePagesProps): ReactElement {
  switch (subpage) {
    case 'generations':
      return <UsageGenerationsPage lockedBrandId={lockedBrandId} />;
    case 'workflow-runs':
      return <WorkflowRunsPage lockedBrandId={lockedBrandId} />;
    default:
      return <UsageOverviewPage lockedBrandId={lockedBrandId} />;
  }
}
