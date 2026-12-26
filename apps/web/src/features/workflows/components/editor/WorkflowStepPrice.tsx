'use client';

import {
  CREDIT_COST_FREE_LABEL,
  formatCreditCost,
} from '@genfeedai/contracts/constants';
import type { WorkflowUIStepPriceProps } from '@genfeedai/workflows/ui';
import {
  selectIsDirty,
  selectWorkflowId,
  useWorkflowStore,
} from '@genfeedai/workflows/ui/stores';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import { useTranslations } from 'next-intl';
import {
  createWorkflowApiService,
  type WorkflowApiService,
} from '@/features/workflows/services/workflow-api';

/**
 * The credits one step costs when it runs alone. A single step starts without a
 * question, so its price is next to the button. The server prices the saved
 * step, so nothing shows while there are unsaved changes, while a new price
 * loads, or when the price is not known.
 */
export function WorkflowStepPrice({ nodeId }: WorkflowUIStepPriceProps) {
  const isDirty = useWorkflowStore(selectIsDirty);

  // Unmounting on a change cancels a price still loading, so a save asks again.
  return isDirty ? null : <SavedStepPrice nodeId={nodeId} />;
}

function SavedStepPrice({ nodeId }: WorkflowUIStepPriceProps) {
  const translate = useTranslations('pages.workflows');
  const workflowId = useWorkflowStore(selectWorkflowId);
  const { data, isError, isFetching } = useAuthedQuery({
    enabled: Boolean(workflowId),
    queryFn: (service: WorkflowApiService, signal) =>
      service.getCreditsEstimate(workflowId ?? '', {
        nodeIds: [nodeId],
        signal,
      }),
    queryKey: ['workflow-credits-estimate', workflowId, nodeId],
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    service: createWorkflowApiService,
    staleTime: 0,
  });
  const credits = data?.totalCredits;

  if (!workflowId || isFetching || isError || typeof credits !== 'number') {
    return null;
  }

  if (data?.maximumCredits !== undefined)
    return (
      <UsageCostNote credits={credits} maximumCredits={data.maximumCredits} />
    );
  return (
    <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
      {credits === 0
        ? CREDIT_COST_FREE_LABEL
        : translate('stepPrice', {
            amount: formatCreditCost(credits),
            count: credits,
          })}
    </span>
  );
}
