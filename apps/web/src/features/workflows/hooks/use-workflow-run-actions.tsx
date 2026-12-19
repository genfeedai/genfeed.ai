'use client';

import {
  isTerminalWorkflowExecutionStatus,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import { WorkflowExecutionsService } from '@genfeedai/services/automation/workflow-executions.service';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import {
  CircleStop,
  Download,
  ExternalLink,
  Play,
  RotateCcw,
  Workflow,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useConfirmWorkflowRun } from '@/features/workflows/hooks/use-confirm-workflow-run';
import type {
  WorkflowRunActions,
  WorkflowRunBusyAction,
} from '@/features/workflows/props/run-inspector.props';
import type { ExecutionResult } from '@/features/workflows/services/workflow-api';
import { createWorkflowApiService } from '@/features/workflows/services/workflow-api';
import {
  downloadExecution,
  getRunPath,
  isSystemRun,
} from '@/features/workflows/utils/workflow-run';

const createExecutionsService = (token: string) =>
  WorkflowExecutionsService.getInstance(token);

/**
 * What a person can do with a run in its current state. An action the run does
 * not support is absent, so the run page and the run panel offer the same set.
 */
export function useWorkflowRunActions(
  execution: ExecutionResult | null,
  onBusyChange: (action: WorkflowRunBusyAction | null) => void,
): WorkflowRunActions {
  const translate = useTranslations('common.automation.workflows.runDetail');
  const translateStatus = useTranslations(
    'common.automation.workflowExecutions',
  );
  const { href } = useOrgUrl();
  const queryClient = useQueryClient();
  const getService = useAuthedService(createWorkflowApiService);
  const getExecutionsService = useAuthedService(createExecutionsService);
  const confirmRun = useConfirmWorkflowRun();

  if (!execution) {
    return {};
  }

  const isSystem = isSystemRun(execution);
  const isActive = !isTerminalWorkflowExecutionStatus(execution.status);

  const perform = async (
    action: WorkflowRunBusyAction,
    task: () => Promise<void>,
    failureMessage: string,
  ): Promise<void> => {
    onBusyChange(action);
    try {
      await task();
    } catch (err) {
      NotificationsService.getInstance().error(
        getJsonApiErrorMessage(err, failureMessage),
      );
    } finally {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['workflow-execution', execution.id],
        }),
        queryClient.invalidateQueries({ queryKey: ['workflow-executions'] }),
      ]);
      onBusyChange(null);
    }
  };

  const resume = () =>
    perform(
      'resume',
      async () => {
        const service = await getService();
        const result = await service.resumeExecution(
          execution.workflowId,
          execution.id,
        );
        if (result.status === WorkflowExecutionStatus.FAILED) {
          NotificationsService.getInstance().error(translate('resumeFailed'));
        }
      },
      translate('resumeFailed'),
    );

  const cancel = () =>
    perform(
      'cancel',
      async () => {
        const service = await getExecutionsService();
        await service.cancel(execution.id);
      },
      translate('cancelFailed'),
    );

  const runAgain = () =>
    confirmRun({
      name: getWorkflowExecutionLabel(
        execution,
        translateStatus('unavailableWorkflow'),
      ),
      onConfirm: () =>
        perform(
          'run-again',
          async () => {
            const service = await getService();
            await service.execute(execution.workflowId, {
              inputValues: execution.inputValues,
            });
            NotificationsService.getInstance().success(
              translate('runAgainStarted'),
            );
          },
          translate('runAgainFailed'),
        ),
      runId: execution.id,
      workflowId: execution.workflowId,
    });

  return {
    cancel: isActive
      ? {
          icon: <CircleStop aria-hidden="true" className="size-4" />,
          id: 'cancel',
          label: translate('cancel'),
          onSelect: () => void cancel(),
        }
      : undefined,
    download: {
      icon: <Download aria-hidden="true" className="size-4" />,
      id: 'download',
      label: translate('downloadJson'),
      onSelect: () => downloadExecution(execution),
    },
    openRun: {
      href: href(getRunPath(execution.id)),
      icon: <ExternalLink aria-hidden="true" className="size-4" />,
      id: 'open',
      label: translate('openRun'),
    },
    openWorkflow: isSystem
      ? undefined
      : {
          href: href(
            `${APP_ROUTES.AUTOMATION.WORKFLOWS}/${execution.workflowId}?execution=${execution.id}`,
          ),
          icon: <Workflow aria-hidden="true" className="size-4" />,
          id: 'workflow',
          label: translate('viewWorkflow'),
        },
    resume:
      !isSystem && execution.isResumable === true
        ? {
            icon: <Play aria-hidden="true" className="size-4" />,
            id: 'resume',
            label: translate('resume'),
            onSelect: () => void resume(),
          }
        : undefined,
    runAgain:
      !isSystem && !isActive && execution.workflow
        ? {
            icon: <RotateCcw aria-hidden="true" className="size-4" />,
            id: 'run-again',
            label: translate('runAgain'),
            onSelect: () => void runAgain(),
          }
        : undefined,
  };
}
