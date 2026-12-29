import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { Task, TasksService } from '@services/management/tasks.service';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import type { UsePlanningConversationParams } from '@/features/workspace/props/workspace-planning-conversation.props';
import { useWorkspaceTaskHref } from './use-workspace-task-href';

export type { UsePlanningConversationParams } from '@/features/workspace/props/workspace-planning-conversation.props';

/**
 * Ensures a task's planning thread exists and navigates to it. Extracted so
 * both the workspace page and the standalone tasks page can open the same
 * planning conversation instead of each re-implementing the round trip.
 */
export function usePlanningConversation({
  onError,
  onTaskUpdated,
  setBusyTaskId,
}: UsePlanningConversationParams) {
  const { getToken } = useAuthIdentity();
  const { push } = useRouter();
  const taskHref = useWorkspaceTaskHref();

  const openPlanningConversation = useCallback(
    async (task: Task) => {
      setBusyTaskId(task.id);

      try {
        const token = await resolveAuthToken(getToken);
        if (!token) {
          onError('Authentication token unavailable.');
          return;
        }

        const service = TasksService.getInstance(token);
        const planningThread = await service.ensurePlanningThread(task.id);

        onTaskUpdated(
          new Task({ ...task, planningThreadId: planningThread.threadId }),
        );

        push(
          taskHref(task, `${APP_ROUTES.AGENT.ROOT}/${planningThread.threadId}`),
        );
      } catch (error) {
        onError(
          getJsonApiErrorMessage(
            error,
            'Failed to open the planning conversation.',
          ),
        );
      } finally {
        setBusyTaskId(null);
      }
    },
    [getToken, onError, onTaskUpdated, push, setBusyTaskId, taskHref],
  );

  return { openPlanningConversation };
}
