import {
  type AgentReviewNotificationPayload,
  readNotificationSourcePath,
  type WorkflowStatusNotificationPayload,
} from '@api/services/notifications/workflow-notifications/workflow-notification.constants';
import { AgentFailureReason } from '@genfeedai/contracts';

export function readWorkflowNotificationPayload(
  value: unknown,
): WorkflowStatusNotificationPayload | AgentReviewNotificationPayload | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const payload = value as Record<string, unknown>;
  if (payload.kind === 'agent_review') {
    if (
      payload.version !== 1 ||
      typeof payload.strategyId !== 'string' ||
      typeof payload.strategyLabel !== 'string' ||
      typeof payload.postId !== 'string' ||
      typeof payload.platform !== 'string' ||
      typeof payload.autoPublishEnabled !== 'boolean' ||
      typeof payload.approvalStreak !== 'number' ||
      !Number.isSafeInteger(payload.approvalStreak) ||
      payload.approvalStreak < 0 ||
      typeof payload.expired !== 'boolean' ||
      typeof payload.summary !== 'string'
    )
      return null;
    return {
      approvalStreak: payload.approvalStreak,
      autoPublishEnabled: payload.autoPublishEnabled,
      expired: payload.expired,
      kind: 'agent_review',
      platform: payload.platform,
      postId: payload.postId,
      ...(readNotificationSourcePath(payload.sourcePath)
        ? { sourcePath: readNotificationSourcePath(payload.sourcePath) }
        : {}),
      strategyId: payload.strategyId,
      strategyLabel: payload.strategyLabel.slice(0, 300),
      summary: payload.summary.slice(0, 2000),
      version: 1,
    };
  }

  if (
    payload.version !== 1 ||
    typeof payload.executionId !== 'string' ||
    typeof payload.workflowId !== 'string' ||
    typeof payload.workflowLabel !== 'string' ||
    (payload.status !== 'completed' && payload.status !== 'failed')
  ) {
    return null;
  }

  let failure: WorkflowStatusNotificationPayload['failure'] = null;
  if (payload.failure !== undefined && payload.failure !== null) {
    if (typeof payload.failure !== 'object') return null;
    const rawFailure = payload.failure as Record<string, unknown>;
    if (
      !Object.values(AgentFailureReason).some(
        (reason) => reason === rawFailure.reason,
      ) ||
      typeof rawFailure.title !== 'string' ||
      typeof rawFailure.summary !== 'string' ||
      (rawFailure.recovery !== null &&
        typeof rawFailure.recovery !== 'string') ||
      typeof rawFailure.isConfigurationError !== 'boolean' ||
      typeof rawFailure.isRetryable !== 'boolean'
    )
      return null;
    failure = {
      detail: null,
      isConfigurationError: rawFailure.isConfigurationError,
      isRetryable: rawFailure.isRetryable,
      reason: rawFailure.reason as AgentFailureReason,
      recovery: rawFailure.recovery as string | null,
      summary: rawFailure.summary,
      title: rawFailure.title,
    };
  }

  return {
    error: typeof payload.error === 'string' ? payload.error : null,
    executionId: payload.executionId,
    failure,
    ...(readNotificationSourcePath(payload.sourcePath)
      ? { sourcePath: readNotificationSourcePath(payload.sourcePath) }
      : {}),
    status: payload.status,
    ...(typeof payload.strategyId === 'string'
      ? { strategyId: payload.strategyId }
      : {}),
    ...(typeof payload.summary === 'string'
      ? { summary: payload.summary.slice(0, 2000) }
      : {}),
    trigger: typeof payload.trigger === 'string' ? payload.trigger : null,
    version: 1,
    workflowId: payload.workflowId,
    workflowLabel: payload.workflowLabel,
  };
}
