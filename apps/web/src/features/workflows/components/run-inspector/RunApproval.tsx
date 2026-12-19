'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import { Check, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { RunApprovalProps } from '@/features/workflows/props/run-inspector.props';
import { createWorkflowApiService } from '@/features/workflows/services/workflow-api';
import {
  getPendingApproval,
  getStepName,
} from '@/features/workflows/utils/workflow-run';

/**
 * Asks for the decision a run is waiting for. Renders nothing for a run that
 * waits for nobody.
 */
export default function RunApproval({
  actionContext,
  execution,
  onDecided,
}: RunApprovalProps) {
  const translate = useTranslations('common.automation.workflows.runDetail');
  const queryClient = useQueryClient();
  const getService = useAuthedService(createWorkflowApiService);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const pendingApproval = getPendingApproval(execution);

  if (!pendingApproval) {
    return null;
  }

  const decide = async (isApproved: boolean): Promise<void> => {
    setIsSubmitting(true);
    try {
      const service = await getService();
      await service.submitApproval(
        execution.workflowId,
        execution.id,
        pendingApproval.nodeId,
        isApproved,
        isApproved ? undefined : 'Rejected by a reviewer',
        actionContext,
      );
      onDecided?.();
    } catch (err) {
      NotificationsService.getInstance().error(
        getJsonApiErrorMessage(err, translate('approvalFailed')),
      );
    } finally {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['workflow-execution', execution.id],
        }),
        queryClient.invalidateQueries({ queryKey: ['workflow-executions'] }),
      ]);
      setIsSubmitting(false);
    }
  };

  return (
    <Alert variant="warning">
      <AlertTitle>{translate('awaitingApproval')}</AlertTitle>
      <AlertDescription>
        <MetaLine
          isInline
          items={[
            getStepName(execution, pendingApproval.nodeId),
            pendingApproval.requestedAt
              ? formatShortDate(pendingApproval.requestedAt)
              : null,
          ]}
        />
      </AlertDescription>
      <AlertActions>
        <Button
          disabled={isSubmitting}
          icon={<Check aria-hidden="true" className="size-4" />}
          onClick={() => void decide(true)}
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
          withWrapper={false}
        >
          {translate('approve')}
        </Button>
        <Button
          disabled={isSubmitting}
          icon={<X aria-hidden="true" className="size-4" />}
          onClick={() => void decide(false)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          {translate('reject')}
        </Button>
      </AlertActions>
    </Alert>
  );
}
