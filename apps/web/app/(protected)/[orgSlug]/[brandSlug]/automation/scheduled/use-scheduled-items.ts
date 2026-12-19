'use client';

import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  AgentStrategiesService,
  type AgentStrategy,
} from '@services/automation/agent-strategies.service';
import {
  type ScheduledConversation,
  ScheduledConversationsService,
} from '@services/automation/scheduled-conversations.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import type {
  ScheduledItem,
  UseScheduledItemsOptions,
  UseScheduledItemsReturn,
} from '@/features/automation/props/scheduled.props';
import {
  createWorkflowApiService,
  type WorkflowApiService,
} from '@/features/workflows/services/workflow-api';
import type { WorkflowSummary } from '@/features/workflows/services/workflow-api.types';
import { buildScheduledItems } from './scheduled-items';

export const SCHEDULED_QUERY_KEY = ['automation-scheduled'] as const;
const WORKFLOWS_PAGE_SIZE = 100;
/** A schedule list that needs more than this is a data problem, not a page. */
const MAX_WORKFLOW_PAGES = 20;

async function fetchScheduledWorkflows(
  service: WorkflowApiService,
  brandId: string | undefined,
): Promise<WorkflowSummary[]> {
  const workflows: WorkflowSummary[] = [];

  for (let page = 1; page <= MAX_WORKFLOW_PAGES; page += 1) {
    const result = await service.listPage({
      ...(brandId ? { brandId } : {}),
      limit: WORKFLOWS_PAGE_SIZE,
      page,
      scheduled: true,
    });
    workflows.push(...result.items);
    if (page >= result.pagination.pages) {
      break;
    }
  }

  return workflows;
}

/**
 * Everything on a schedule for the brand: workflows with a cron, every
 * agent and every scheduled conversation. Each kind keeps its own API; this hook only merges the lists and
 * routes Run now and Pause/Resume to the right one.
 */
export function useScheduledItems({
  brandId,
  isReady,
}: UseScheduledItemsOptions): UseScheduledItemsReturn {
  const translate = useTranslations('common.automation.scheduled');
  const queryClient = useQueryClient();
  const getWorkflowService = useAuthedService(createWorkflowApiService);
  const getAgentService = useAuthedService((token: string) =>
    AgentStrategiesService.getInstance(token),
  );
  const getConversationService = useAuthedService((token: string) =>
    ScheduledConversationsService.getInstance(token),
  );

  const workflowsQuery = useAuthedQuery<WorkflowApiService, WorkflowSummary[]>({
    isReady,
    queryFn: (service) => fetchScheduledWorkflows(service, brandId),
    queryKey: [...SCHEDULED_QUERY_KEY, 'workflows', brandId ?? null],
    service: createWorkflowApiService,
  });
  const agentsQuery = useAuthedQuery<AgentStrategiesService, AgentStrategy[]>({
    isReady,
    queryFn: (service) => service.list(brandId ? { brandId } : undefined),
    queryKey: [...SCHEDULED_QUERY_KEY, 'agents', brandId ?? null],
    service: (token) => AgentStrategiesService.getInstance(token),
  });

  const conversationsQuery = useAuthedQuery<
    ScheduledConversationsService,
    ScheduledConversation[]
  >({
    isReady,
    queryFn: (service) => service.list(brandId ? { brandId } : undefined),
    queryKey: [...SCHEDULED_QUERY_KEY, 'conversations', brandId ?? null],
    service: (token) => ScheduledConversationsService.getInstance(token),
  });

  const workflows = workflowsQuery.data;
  const strategies = agentsQuery.data;
  const conversations = useMemo(
    () => conversationsQuery.data ?? [],
    [conversationsQuery.data],
  );
  const items = useMemo(
    () =>
      buildScheduledItems({
        conversations,
        strategies: strategies ?? [],
        workflows: workflows ?? [],
      }),
    [conversations, strategies, workflows],
  );

  const { refetch: refetchWorkflows } = workflowsQuery;
  const { refetch: refetchAgents } = agentsQuery;
  const { refetch: refetchConversations } = conversationsQuery;
  const refresh = useCallback(async () => {
    await Promise.all([
      refetchWorkflows(),
      refetchAgents(),
      refetchConversations(),
    ]);
  }, [refetchAgents, refetchConversations, refetchWorkflows]);

  const onToggle = useCallback(
    async (item: ScheduledItem) => {
      const isPaused = item.status === 'paused';
      try {
        if (item.kind === 'workflow' && item.cadence.kind === 'cron') {
          const service = await getWorkflowService();
          await service.updateSchedule(item.id, {
            isScheduleEnabled: isPaused,
            schedule: item.cadence.cron,
            timezone: item.timezone,
          });
        } else if (item.kind === 'conversation') {
          const service = await getConversationService();
          await service.update(item.id, { isEnabled: isPaused });
        } else {
          const service = await getAgentService();
          await service.setActive(item.id, isPaused);
        }
        await queryClient.invalidateQueries({ queryKey: SCHEDULED_QUERY_KEY });
      } catch (cause) {
        logger.error('Failed to update schedule', { cause, id: item.id });
        NotificationsService.getInstance().error(translate('errors.update'));
      }
    },
    [
      getAgentService,
      getConversationService,
      getWorkflowService,
      queryClient,
      translate,
    ],
  );

  const onRunNow = useCallback(
    async (item: ScheduledItem) => {
      try {
        if (item.kind === 'workflow') {
          const service = await getWorkflowService();
          await service.execute(item.id);
        } else if (item.kind === 'conversation') {
          const service = await getConversationService();
          await service.runNow(item.id);
        } else {
          const service = await getAgentService();
          await service.runNow(item.id);
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: SCHEDULED_QUERY_KEY }),
          queryClient.invalidateQueries({ queryKey: ['workflow-executions'] }),
        ]);
      } catch (cause) {
        logger.error('Failed to run schedule', { cause, id: item.id });
        NotificationsService.getInstance().error(translate('errors.run'));
      }
    },
    [
      getAgentService,
      getConversationService,
      getWorkflowService,
      queryClient,
      translate,
    ],
  );

  const error =
    workflowsQuery.error ?? agentsQuery.error ?? conversationsQuery.error;
  const hasItems = items.length > 0;

  return {
    conversations,
    // A failed refresh keeps the rows already loaded; only an empty list shows the failure.
    error: hasItems ? null : error,
    hasPartialError: hasItems && Boolean(error),
    isLoading:
      workflowsQuery.isLoading ||
      agentsQuery.isLoading ||
      conversationsQuery.isLoading,
    items,
    onRunNow,
    onToggle,
    refresh,
  };
}
