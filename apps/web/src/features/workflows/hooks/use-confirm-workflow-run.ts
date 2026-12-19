'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { formatCreditCost } from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { NotificationsService } from '@services/core/notifications.service';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { ConfirmWorkflowRunInput } from '@/features/workflows/props/run-inspector.props';
import { createWorkflowApiService } from '@/features/workflows/services/workflow-api';

/**
 * Asks before a run starts, because a run spends credits. With a `workflowId`
 * the question states the estimated price.
 */
export function useConfirmWorkflowRun() {
  const translate = useTranslations('common.automation.workflows.runConfirm');
  const getService = useAuthedService(createWorkflowApiService);
  const { openConfirm } = useConfirmModal();

  return useCallback(
    async ({
      name,
      onConfirm,
      runId,
      workflowId,
    }: ConfirmWorkflowRunInput): Promise<void> => {
      let message = translate('unpriced', { name });

      if (workflowId) {
        try {
          const service = await getService();
          const estimate = await service.getCreditsEstimate(workflowId, {
            runId,
          });
          if (estimate.totalCredits !== null) {
            const credits = formatCreditCost(estimate.totalCredits);

            if (estimate.hasInsufficientCredits) {
              NotificationsService.getInstance().error(
                translate('insufficient', { credits, name }),
              );
              return;
            }
            if (estimate.totalCredits > 0) {
              message = translate('priced', { credits, name });
            }
          }
        } catch {
          // The service logged it. The question still says credits are spent.
        }
      }

      openConfirm({
        confirmLabel: translate('confirm'),
        isOpen: true,
        label: translate('title'),
        message,
        onConfirm,
      });
    },
    [getService, openConfirm, translate],
  );
}
