'use client';

import {
  selectIsDirty,
  selectWorkflowId,
  useWorkflowStore,
} from '@genfeedai/workflows/ui/stores';
import { formatNumberWithCommas } from '@helpers/formatting/format/format.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { CreditCard } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  createWorkflowApiService,
  type WorkflowApiService,
} from '@/features/workflows/services/workflow-api';

/**
 * What a run of the saved workflow costs. The server prices it, so the badge
 * shows that price or nothing: never while there are unsaved changes, while a
 * new price loads, or when a step has no known price.
 */
export function CloudCreditsIndicator() {
  const isDirty = useWorkflowStore(selectIsDirty);

  // Unmounting on a change cancels a price still loading, so a save asks again.
  return isDirty ? null : <SavedWorkflowPrice />;
}

function SavedWorkflowPrice() {
  const translate = useTranslations('pages.workflows.status');
  const workflowId = useWorkflowStore(selectWorkflowId);
  const { data, isError, isFetching } = useAuthedQuery({
    enabled: Boolean(workflowId),
    queryFn: (service: WorkflowApiService, signal) =>
      service.getCreditsEstimate(workflowId ?? '', { signal }),
    queryKey: ['workflow-credits-estimate', workflowId],
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    service: createWorkflowApiService,
    staleTime: 0,
  });

  if (!workflowId || isFetching || isError || !data?.totalCredits) {
    return null;
  }

  return (
    <SimpleTooltip label={translate('estimatedCost')}>
      <div className="flex items-center gap-1.5 rounded border border-border bg-background px-2 py-1 text-sm text-muted-foreground">
        <CreditCard className="size-3.5" />
        <span className="font-mono text-xs">
          {translate('creditEstimate', {
            credits: formatNumberWithCommas(data.totalCredits),
          })}
        </span>
      </div>
    </SimpleTooltip>
  );
}
