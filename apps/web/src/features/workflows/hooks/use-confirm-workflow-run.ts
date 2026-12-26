'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { getUsageCostNotice } from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { NotificationsService } from '@services/core/notifications.service';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { ConfirmWorkflowRunInput } from '@/features/workflows/props/run-inspector.props';
import { createWorkflowApiService } from '@/features/workflows/services/workflow-api';

/**
 * Asks before a run starts, because a run spends credits. With a `workflowId`
 * the question names the share of what is left when the run takes a large one,
 * and a run the balance does not cover never starts.
 */
export function useConfirmWorkflowRun() {
  const translate = useTranslations('pages.automation.workflows.runConfirm');
  const usage = useTranslations('ui.usageCostNote');
  const getService = useAuthedService(createWorkflowApiService);
  const { openConfirm } = useConfirmModal();

  return useCallback(
    async ({
      inputValues,
      name,
      nodeIds,
      onCancel,
      onConfirm,
      runId,
      runs = 1,
      workflowId,
    }: ConfirmWorkflowRunInput): Promise<void> => {
      let message = translate('ordinary', { name });

      if (workflowId) {
        try {
          const service = await getService();
          const estimate = await service.getCreditsEstimate(workflowId, {
            inputValues,
            nodeIds,
            runId,
          });
          if (estimate.totalCredits !== null) {
            const totalCredits = estimate.totalCredits * runs;
            if (
              estimate.hasInsufficientCredits ||
              totalCredits > estimate.availableCredits
            ) {
              NotificationsService.getInstance().error(
                translate('insufficient', { name }),
              );
              onCancel?.();
              return;
            }
            const notice = getUsageCostNotice(
              totalCredits,
              estimate.availableCredits,
            );
            if (totalCredits === 0) {
              message = translate('free', { name });
            } else if (notice?.kind === 'large') {
              message = translate('large', { name, percent: notice.percent });
            }
            if (
              estimate.maximumCredits !== undefined &&
              estimate.estimatedCredits !== undefined
            ) {
              message +=
                ' ' +
                usage('bounds', {
                  estimate: estimate.estimatedCredits * runs,
                  maximum: estimate.maximumCredits * runs,
                });
            }
          }
        } catch {
          // The service logged it. The question still says usage is spent.
        }
      }

      openConfirm({
        confirmLabel: translate('confirm'),
        isOpen: true,
        label: translate('title'),
        message,
        onClose: onCancel,
        onConfirm,
      });
    },
    [getService, openConfirm, translate, usage],
  );
}
