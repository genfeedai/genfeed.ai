'use client';

import { usePlanningConversation } from '@app/(protected)/[orgSlug]/[brandSlug]/workspace/use-planning-conversation';
import { updateCachedQueries } from '@hooks/auth/update-cached-queries/update-cached-queries';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useRefreshScope } from '@hooks/auth/use-refresh-scope/use-refresh-scope';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import {
  type TaskComment,
  TaskCommentsService,
} from '@services/management/task-comments.service';
import {
  type CreateTaskInput,
  type Task,
  TasksService,
} from '@services/management/tasks.service';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import type { TaskCommentDraft } from '@/features/tasks/components/task-comment-composer';
import type {
  TaskDetailModel,
  UseTaskDetailParams,
} from '@/features/tasks/props/task-detail.props';
import {
  TASK_DETAIL_QUERY_KEY,
  TASKS_LIST_QUERY_KEY,
} from '@/lib/constants/tasks-query-keys';

const EMPTY_COMMENTS: TaskComment[] = [];
const EMPTY_CHILDREN: Task[] = [];

type TaskCommentsServiceFactory = (taskId: string) => TaskCommentsService;

function createTaskCommentsServices(token: string): TaskCommentsServiceFactory {
  return (taskId) => TaskCommentsService.getInstanceForTask(token, taskId);
}

function taskDetailQueryKey(issueId: string, useIdentifier: boolean) {
  return [
    ...TASK_DETAIL_QUERY_KEY,
    useIdentifier ? 'identifier' : 'id',
    issueId,
  ] as const;
}

/** Runs a read and reports a failure to the logger before it reaches the query. */
async function reportingFailure<T>(
  read: () => Promise<T>,
  issueId: string,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    logger.error('Failed to load task detail', { error, issueId });
    throw error;
  }
}

function taskChildrenQueryKey(taskId: string) {
  return ['task-children', taskId] as const;
}

/** Shared with every other reader of a task's comments. */
function taskCommentsQueryKey(taskId: string) {
  return ['task-comments', taskId] as const;
}

/**
 * Reads one task, its sub-tasks and its comments through React Query, so
 * reopening a task paints it at once and refreshes it in the background, and
 * returns every change a person can make to it. The modal and the task's own
 * page both render from this one model.
 */
export function useTaskDetail({
  issueId,
  useIdentifier = false,
}: UseTaskDetailParams): TaskDetailModel {
  const translate = useTranslations('pages.tasks.detail');
  const queryClient = useQueryClient();
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  const [isReviewing, setIsReviewing] = useState(false);
  // Comments posted while no list could be read stay on screen until a read
  // that holds them lands; the partial list is never cached as the whole one.
  const [postedComments, setPostedComments] = useState<
    { comment: TaskComment; taskId: string }[]
  >([]);

  const detailQuery = useAuthedQuery<TasksService, Task | null>({
    queryFn: (service) =>
      reportingFailure(
        () =>
          useIdentifier
            ? service.getByIdentifier(issueId)
            : service.findOne(issueId),
        issueId,
      ),
    queryKey: taskDetailQueryKey(issueId, useIdentifier),
    service: (token: string) => TasksService.getInstance(token),
  });
  const task = detailQuery.data ?? null;
  const taskId = task?.id ?? '';

  // Sub-tasks read on their own: a failed read never hides the task.
  const childrenQuery = useAuthedQuery<TasksService, Task[]>({
    enabled: Boolean(taskId),
    queryFn: (service) =>
      reportingFailure(() => service.getChildren(taskId), issueId),
    queryKey: taskChildrenQueryKey(taskId),
    service: (token: string) => TasksService.getInstance(token),
  });
  const children = taskId
    ? (childrenQuery.data ?? EMPTY_CHILDREN)
    : EMPTY_CHILDREN;

  const commentsQuery = useAuthedQuery<
    TaskCommentsServiceFactory,
    TaskComment[]
  >({
    enabled: Boolean(taskId),
    queryFn: (forTask) =>
      reportingFailure(() => forTask(taskId).list(), issueId),
    queryKey: taskCommentsQueryKey(taskId),
    service: createTaskCommentsServices,
  });
  const comments = useMemo(() => {
    if (!taskId) {
      return EMPTY_COMMENTS;
    }
    const listed = commentsQuery.data ?? EMPTY_COMMENTS;
    const unlisted = postedComments
      .filter((posted) => posted.taskId === taskId)
      .map((posted) => posted.comment)
      .filter((posted) => !listed.some((comment) => comment.id === posted.id));
    return unlisted.length > 0 ? [...listed, ...unlisted] : listed;
  }, [commentsQuery.data, postedComments, taskId]);

  // A failed background refresh keeps the task on screen. Sub-tasks and
  // comments hold the page only on their first read: a retry after a failed
  // read never swaps the page for the skeleton.
  const isLoading =
    detailQuery.isPending ||
    (Boolean(taskId) &&
      ((childrenQuery.isPending && !childrenQuery.isFetched) ||
        (commentsQuery.isPending && !commentsQuery.isFetched)));

  const getTasksService = useAuthedService((token) =>
    TasksService.getInstance(token),
  );
  const getCommentsService = useAuthedService((token) =>
    TaskCommentsService.getInstanceForTask(token, taskId || issueId),
  );
  const refreshTaskLists = useRefreshScope(TASKS_LIST_QUERY_KEY);

  /** Puts a saved task into every cached read of it, by id and by identifier. */
  const cacheTask = useCallback(
    async (updated: Task) => {
      await queryClient.cancelQueries({ queryKey: TASK_DETAIL_QUERY_KEY });
      await updateCachedQueries<Task>(
        queryClient,
        {
          predicate: (query) =>
            (query.state.data as Task | undefined)?.id === updated.id,
          queryKey: TASK_DETAIL_QUERY_KEY,
        },
        () => updated,
      );
    },
    [queryClient],
  );

  const updateTask = useCallback(
    async (
      targetId: string,
      input: Partial<CreateTaskInput>,
    ): Promise<boolean> => {
      try {
        const service = await getTasksService();
        const updated = await service.updateTask(targetId, input);
        if (targetId === taskId) {
          await cacheTask(updated);
        } else {
          await queryClient.invalidateQueries({
            queryKey: taskChildrenQueryKey(taskId),
          });
        }
        // Task lists elsewhere filter and count by status: read them again.
        await refreshTaskLists();
        return true;
      } catch (error) {
        logger.error('Failed to update task', { error, input, targetId });
        notificationsService.error(translate('updateError'));
        return false;
      }
    },
    [
      cacheTask,
      getTasksService,
      notificationsService,
      queryClient,
      refreshTaskLists,
      taskId,
      translate,
    ],
  );

  const addSubTask = useCallback(
    async (title: string): Promise<boolean> => {
      if (!taskId || !title.trim()) {
        return false;
      }
      try {
        const service = await getTasksService();
        await service.createTask({ parentId: taskId, title: title.trim() });
        await queryClient.invalidateQueries({
          queryKey: taskChildrenQueryKey(taskId),
        });
        return true;
      } catch (error) {
        logger.error('Failed to add sub-task', { error, taskId });
        notificationsService.error(translate('addSubTaskError'));
        return false;
      }
    },
    [getTasksService, notificationsService, queryClient, taskId, translate],
  );

  const review = useCallback(
    async (action: 'approve' | 'dismiss' | 'request-changes') => {
      if (!taskId) {
        return;
      }
      setIsReviewing(true);
      try {
        const service = await getTasksService();
        const updated =
          action === 'approve'
            ? await service.approve(taskId)
            : action === 'dismiss'
              ? await service.dismiss(taskId)
              : await service.requestChanges(
                  taskId,
                  'Please revise this task.',
                );
        await cacheTask(updated);
        await refreshTaskLists();
      } catch (error) {
        logger.error('Failed to review task', { action, error, taskId });
        notificationsService.error(translate('actionError'));
      } finally {
        setIsReviewing(false);
      }
    },
    [
      cacheTask,
      getTasksService,
      notificationsService,
      refreshTaskLists,
      taskId,
      translate,
    ],
  );

  const changeOutput = useCallback(
    async (action: 'keep' | 'trash' | 'unkeep', outputId: string) => {
      if (!taskId) {
        return;
      }
      setIsReviewing(true);
      try {
        const service = await getTasksService();
        const updated =
          action === 'keep'
            ? await service.keepOutput(taskId, outputId)
            : action === 'trash'
              ? await service.trashOutput(taskId, outputId)
              : await service.unkeepOutput(taskId, outputId);
        await cacheTask(updated);
      } catch (error) {
        logger.error('Failed to change task output', { action, error, taskId });
        notificationsService.error(translate('actionError'));
      } finally {
        setIsReviewing(false);
      }
    },
    [cacheTask, getTasksService, notificationsService, taskId, translate],
  );

  const onPlanningError = useCallback(
    (message: string) => notificationsService.error(message),
    [notificationsService],
  );
  const onPlanningTaskUpdated = useCallback(
    (updated: Task) => {
      void cacheTask(updated);
    },
    [cacheTask],
  );
  const setBusyTaskId = useCallback(
    (busyId: string | null) => setIsReviewing(busyId !== null),
    [],
  );
  const { openPlanningConversation } = usePlanningConversation({
    onError: onPlanningError,
    onTaskUpdated: onPlanningTaskUpdated,
    setBusyTaskId,
  });
  const planNextSteps = useCallback(async () => {
    if (task) {
      await openPlanningConversation(task);
    }
  }, [openPlanningConversation, task]);

  const addComment = useCallback(
    async ({ body, mentionedUserIds }: TaskCommentDraft): Promise<boolean> => {
      if (!taskId || !body.trim() || isSubmittingComment) {
        return false;
      }
      setIsSubmittingComment(true);
      try {
        const commentsService = await getCommentsService();
        const newComment = await commentsService.addComment(
          body.trim(),
          mentionedUserIds,
        );
        setPostedComments((current) => [
          ...current,
          { comment: newComment, taskId },
        ]);
        // Appended to a cached list; with none cached (the read failed), the
        // list reads again and the posted comment shows until it lands.
        await updateCachedQueries<TaskComment[]>(
          queryClient,
          { queryKey: taskCommentsQueryKey(taskId) },
          (current) => [...current, newComment],
        );
        return true;
      } catch (error) {
        logger.error('Failed to add task comment', { error, taskId });
        notificationsService.error(translate('commentError'));
        return false;
      } finally {
        setIsSubmittingComment(false);
      }
    },
    [
      getCommentsService,
      isSubmittingComment,
      notificationsService,
      queryClient,
      taskId,
      translate,
    ],
  );

  return {
    addComment,
    addSubTask,
    changeOutput,
    children,
    comments,
    isLoading,
    isReviewing,
    isSubmittingComment,
    planNextSteps,
    review,
    task,
    updateTask,
  };
}
