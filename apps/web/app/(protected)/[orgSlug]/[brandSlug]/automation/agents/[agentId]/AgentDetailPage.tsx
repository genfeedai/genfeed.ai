'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import {
  AgentAutonomyMode,
  ButtonSize,
  ButtonVariant,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type { IPaginatedResponse } from '@genfeedai/contracts/interfaces';
import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';

import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import { useVisiblePolling } from '@hooks/ui/use-visible-polling/use-visible-polling';
import type {
  AgentStrategyWorkflowBinding,
  RunAgentStrategyWorkflowInput,
} from '@services/automation/agent-strategies.service';
import {
  AgentStrategiesService,
  type AgentStrategyOpportunity,
} from '@services/automation/agent-strategies.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQuery } from '@tanstack/react-query';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import SubbarOverflowMenu from '@ui/layout/subbar-overflow-menu/SubbarOverflowMenu';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Skeleton } from '@ui/primitives/skeleton';
import { CirclePlay, Cpu, Pencil, Workflow } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useCallback, useMemo, useState } from 'react';
import RecordFactLine from '@/components/record-detail/RecordFactLine';
import { getLimitPercentUsed } from '@/features/agents/limit-share.helper';
import type { AgentDetailPageProps } from '@/features/automation/props/agent-strategy.props';
import { useOpenAgentConversation } from '@/hooks/agent/use-open-agent-conversation/use-open-agent-conversation';
import { useWorkflowExecutions } from '@/hooks/data/workflow-executions/use-workflow-executions';
import AgentWorkflowRunDialog from '../AgentWorkflowRunDialog';
import { isPausedForLowCredits, isPausedWithoutBrand } from '../agent-pause';
import { getAgentTypeLabel } from '../agent-type-display';
import { buildContentAgentUpdatePrompt } from '../content-agent-prompts';
import AgentActivitySection from './AgentActivitySection';
import AgentDailyVideosSection from './AgentDailyVideosSection';
import AgentDetailNeedsYou from './AgentDetailNeedsYou';
import AgentLatestReport from './AgentLatestReport';
import AgentLimitsSection from './AgentLimitsSection';
import AgentOpportunityPanel from './AgentOpportunityPanel';
import AgentStrategyPublishToggles from './AgentStrategyPublishToggles';
import AgentWorkflowBindCard from './AgentWorkflowBindCard';
import { buildAgentDetailFacts } from './agent-detail-facts.helper';
import { useAgentPendingReview } from './use-agent-detail-posts';

import { EXECUTION_LIMIT } from './use-older-agent-activity';

const EMPTY_OPPORTUNITIES: AgentStrategyOpportunity[] = [];

function AgentDetailPageContent({ agentId }: AgentDetailPageProps) {
  const translate = useTranslations('pages.automation.agentHub');
  const detail = useTranslations('pages.automation.agentDetail');
  const cadenceLabels = useTranslations('pages.automation.cadence');
  const notificationsService = NotificationsService.getInstance();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { href } = useOrgUrl();
  const settingsHref = useSettingsHref();
  const collectionScope = useCollectionScope();
  const isReady = isCollectionFetchReady(collectionScope);
  const brandParams = toBrandListParams(collectionScope);
  const requestedOpportunityId = searchParams.get('opportunity');
  const currentOpportunityPage = Number(searchParams.get('page')) || 1;
  const {
    executions,
    pageTotals: executionTotals,
    isLoading: areExecutionsLoading,
    isError: isExecutionsError,
    refresh: refreshExecutions,
  } = useWorkflowExecutions(
    {
      ...brandParams,
      limit: EXECUTION_LIMIT,
      sort: '-createdAt',
      strategyId: agentId,
    },
    { enabled: isReady, organizationId: collectionScope.organizationId },
  );

  const pendingReview = useAgentPendingReview(agentId);
  const pendingReviewCount = pendingReview.data ?? 0;

  const getService = useAuthedService((token: string) =>
    AgentStrategiesService.getInstance(token),
  );
  const {
    data: strategy,
    isLoading: isStrategyLoading,
    isError: isStrategyError,
    refetch,
  } = useQuery({
    queryKey: [
      'agent-strategy',
      collectionScope.organizationId,
      collectionScope.brandId,
      agentId,
    ],
    enabled: isReady && Boolean(agentId),
    queryFn: async () => {
      const agent = await (await getService()).getById(agentId);
      return collectionScope.brandId &&
        (agent.brandId ?? agent.brand?.id) !== collectionScope.brandId
        ? null
        : agent;
    },
  });
  useRegisterBreadcrumbLeaf(agentId, strategy?.label);
  const cadenceEnabled = Boolean(
    strategy &&
      (strategy.publishingCeilingPerWeek !== undefined ||
        strategy.readyDraftReserve !== undefined ||
        (strategy.videosPerDay ?? 0) > 0),
  );
  const {
    data: performance,
    isError: isCadenceError,
    refetch: refetchCadence,
  } = useQuery({
    queryKey: [
      'agent-cadence',
      collectionScope.organizationId,
      collectionScope.brandId,
      agentId,
    ],
    enabled: isReady && cadenceEnabled,
    queryFn: async () => (await getService()).getPerformanceSnapshot(agentId),
  });
  const refresh = useCallback(async () => {
    await refetch();
    if (cadenceEnabled) await refetchCadence();
  }, [refetch, refetchCadence, cadenceEnabled]);
  useVisiblePolling(
    () => {
      void refresh();
      void refreshExecutions();
    },
    { intervalMs: 30_000, isEnabled: isReady },
  );
  const { data: opportunitiesPage, isLoading: isOpportunitiesLoading } =
    useQuery<IPaginatedResponse<AgentStrategyOpportunity>>({
      queryKey: [
        'agent-opportunities',
        collectionScope.organizationId,
        collectionScope.brandId,
        agentId,
        requestedOpportunityId,
        currentOpportunityPage,
      ],
      queryFn: async ({ signal }) => {
        const service = await getService();
        return service.listOpportunities(
          agentId,
          { limit: ITEMS_PER_PAGE, page: currentOpportunityPage },
          signal,
        );
      },
      enabled: isReady && Boolean(strategy) && Boolean(requestedOpportunityId),
    });

  const opportunities = opportunitiesPage?.items ?? EMPTY_OPPORTUNITIES;
  const opportunityPageTotals = opportunitiesPage
    ? {
        totalDocs: opportunitiesPage.total,
        totalPages: opportunitiesPage.totalPages,
      }
    : EMPTY_PAGE_TOTALS;

  const handleToggle = useCallback(async () => {
    if (!strategy) return;
    try {
      const service = await getService();
      await service.setActive(agentId, !strategy.isActive);
      await refresh();
      notificationsService.success('Agent status updated');
    } catch (error) {
      logger.error('Failed to toggle agent', { error });
      notificationsService.error('Failed to update agent status');
    }
  }, [agentId, getService, notificationsService, refresh, strategy]);

  const handleRunNow = useCallback(async () => {
    try {
      const service = await getService();
      await service.runNow(agentId);
      notificationsService.success('Agent run triggered');
      await Promise.all([refresh(), refreshExecutions()]);
    } catch (error) {
      logger.error('Failed to trigger run', { error });
      notificationsService.error('Failed to trigger run');
    }
  }, [agentId, getService, notificationsService, refresh, refreshExecutions]);

  const openAgentConversation = useOpenAgentConversation();

  const handleOpenEdit = useCallback(() => {
    if (!strategy) {
      return;
    }
    openAgentConversation(
      buildContentAgentUpdatePrompt({
        brandId: strategy.brandId ?? collectionScope.brandId,
        id: strategy.id,
        label: strategy.label,
      }),
    );
  }, [collectionScope.brandId, openAgentConversation, strategy]);

  const [workflowDialogOpen, setWorkflowDialogOpen] = useState(false);
  const [workflowBinding, setWorkflowBinding] =
    useState<AgentStrategyWorkflowBinding | null>(null);
  const [isLoadingBinding, setIsLoadingBinding] = useState(false);
  const [isSubmittingWorkflow, setIsSubmittingWorkflow] = useState(false);

  const handleOpenWorkflow = useCallback(async () => {
    setWorkflowDialogOpen(true);
    setWorkflowBinding(null);
    setIsLoadingBinding(true);
    try {
      const service = await getService();
      const binding = await service.getWorkflowBinding(agentId);
      setWorkflowBinding(binding);
    } catch (error) {
      logger.error('Failed to load workflow binding', { error });
      notificationsService.error('Could not load workflow binding');
    } finally {
      setIsLoadingBinding(false);
    }
  }, [agentId, getService, notificationsService]);

  const handleSubmitWorkflow = useCallback(
    async (input: RunAgentStrategyWorkflowInput) => {
      setIsSubmittingWorkflow(true);
      try {
        const service = await getService();
        const result = await service.runWorkflow(agentId, input);
        const executionPath = href(
          `${APP_ROUTES.AUTOMATION.RUNS}/${result.executionId}`,
        );
        notificationsService.success(
          `Workflow started (${result.status}). Opening execution…`,
        );
        setWorkflowDialogOpen(false);
        await refresh();
        router.push(executionPath);
      } catch (error) {
        logger.error('Failed to run agent workflow', { error });
        notificationsService.error(
          getJsonApiErrorMessage(error, 'Failed to run workflow'),
        );
      } finally {
        setIsSubmittingWorkflow(false);
      }
    },
    [agentId, getService, href, notificationsService, refresh, router],
  );

  const selectedOpportunity = useMemo(
    () =>
      requestedOpportunityId
        ? ((opportunities ?? []).find(
            (opportunity) => opportunity.id === requestedOpportunityId,
          ) ?? null)
        : null,
    [opportunities, requestedOpportunityId],
  );

  const typeLabel = getAgentTypeLabel(strategy?.agentType);
  const autonomyLabel =
    strategy?.autonomyMode === AgentAutonomyMode.AUTO_PUBLISH
      ? 'Auto-Publish'
      : 'Supervised';

  // Run now is the one action every agent record supports regardless of
  // state; everything else — status toggle, edit, manual workflow run —
  // moves into the overflow menu.
  const overflow = useMemo<CollectionOverflowAction[]>(() => {
    if (!strategy) {
      return [];
    }
    return [
      {
        icon: <Workflow className="size-4" />,
        id: 'run-workflow',
        label: detail('runWorkflow'),
        onSelect: handleOpenWorkflow,
      },
      {
        icon: <Pencil className="size-4" />,
        id: 'edit',
        label: translate('edit'),
        onSelect: handleOpenEdit,
      },
      {
        id: 'toggle-active',
        label: strategy.isActive ? detail('deactivate') : detail('activate'),
        onSelect: handleToggle,
      },
    ];
  }, [
    detail,
    handleOpenEdit,
    handleOpenWorkflow,
    handleToggle,
    strategy,
    translate,
  ]);

  if (!isReady || isStrategyLoading) {
    return (
      <Container label={detail('title')} icon={Cpu}>
        <Skeleton className="h-64" />
      </Container>
    );
  }

  if (isStrategyError) {
    return (
      <Container label={detail('title')} icon={Cpu}>
        <InlineMessage tone="error">{detail('loadError')}</InlineMessage>
      </Container>
    );
  }

  if (!strategy) {
    return (
      <Container label={detail('title')} icon={Cpu}>
        <EmptyState
          icon={Cpu}
          title={detail('notFound')}
          actions={
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            >
              <Link href={href(APP_ROUTES.AUTOMATION.AGENTS)}>
                {detail('backToAgents')}
              </Link>
            </Button>
          }
        />
      </Container>
    );
  }

  const isLowCreditPause = isPausedForLowCredits(strategy);
  const activeLabel = strategy.isActive
    ? detail('statusActive')
    : detail('statusInactive');
  const pausedLabel = isPausedWithoutBrand(strategy)
    ? detail('pausedWithoutBrand')
    : activeLabel;
  const statusLabel = isLowCreditPause
    ? detail('pausedLowCredits')
    : pausedLabel;

  return (
    <Container
      label={strategy.label}
      icon={Cpu}
      overflow={<SubbarOverflowMenu actions={overflow} />}
      right={
        <SubbarControls
          primaryAction={
            <Button
              icon={<CirclePlay />}
              label={translate('runNow')}
              onClick={handleRunNow}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
            />
          }
        />
      }
    >
      <div className="space-y-6">
        <RecordFactLine
          facts={buildAgentDetailFacts(
            strategy,
            { autonomy: autonomyLabel, status: statusLabel, type: typeLabel },
            {
              autonomy: detail('factAutonomy'),
              brand: detail('factBrand'),
              dailyLimit: detail('dailyLimitUsed'),
              lastRun: detail('factLastRun'),
              nextRun: detail('factNextRun'),
              status: detail('factStatus'),
              type: detail('factType'),
            },
          )}
          maxVisible={7}
        />

        {pendingReview.isError && (
          <InlineMessage tone="error">{detail('contentError')}</InlineMessage>
        )}
        <AgentDetailNeedsYou
          failureCount={strategy.consecutiveFailures}
          failuresDescription={detail('needsYouFailures', {
            count: strategy.consecutiveFailures,
          })}
          isPausedForLowCredits={isLowCreditPause}
          lowCreditsDescription={detail('needsYouLowCredits')}
          pendingReviewCount={pendingReviewCount}
          pendingReviewDescription={detail('needsYouPendingReview', {
            count: pendingReviewCount,
          })}
          reviewHref={href(APP_ROUTES.PUBLISHING.APPROVALS)}
          reviewLabel={detail('reviewContent')}
          runsHref={href(APP_ROUTES.AUTOMATION.RUNS)}
          title={detail('needsYouTitle')}
          topUpHref={settingsHref(APP_ROUTES.SETTINGS.CREDITS)}
          topUpLabel={detail('topUp')}
          viewRunsLabel={detail('viewRuns')}
        />

        <AgentLatestReport
          agentId={agentId}
          key={`report-${collectionScope.organizationId}-${collectionScope.brandId}-${agentId}`}
        />

        <AgentLimitsSection
          agentId={agentId}
          hasOwnCadence={cadenceEnabled}
          onSaved={refresh}
          strategy={strategy}
        />

        <AgentStrategyPublishToggles
          agentId={agentId}
          strategy={strategy}
          onSaved={refresh}
        />

        <AgentDailyVideosSection
          agentId={agentId}
          strategy={strategy}
          onSaved={refresh}
        />

        <AgentWorkflowBindCard
          agentId={agentId}
          strategy={strategy}
          onBound={refresh}
        />

        {cadenceEnabled && performance?.cadence && (
          <div className="space-y-2">
            <KPISection
              title={cadenceLabels('title')}
              gridCols={{ desktop: 3, mobile: 1 }}
              items={[
                {
                  label: cadenceLabels('scheduled'),
                  value: performance.cadence.week,
                },
                {
                  label: cadenceLabels('ready'),
                  value: performance.cadence.readyDrafts,
                },
                {
                  label: cadenceLabels('pending'),
                  value: performance.cadence.pendingDrafts,
                },
              ]}
            />
            {performance.cadence.reasons.map((reason) => (
              <p key={reason} className="text-sm text-muted-foreground">
                {reason}
              </p>
            ))}
          </div>
        )}
        {cadenceEnabled && isCadenceError && (
          <InlineMessage tone="muted">
            {cadenceLabels('unavailable')}
          </InlineMessage>
        )}

        <KPISection
          title={detail('usage')}
          gridCols={{ desktop: 4, mobile: 2 }}
          items={[
            {
              label: detail('dailyLimitUsed'),
              value: `${getLimitPercentUsed(strategy.creditsUsedToday, strategy.dailyCreditBudget)}%`,
            },
            {
              label: detail('weeklyLimitUsed'),
              value: `${getLimitPercentUsed(strategy.creditsUsedThisWeek, strategy.weeklyCreditBudget)}%`,
            },
            {
              label: detail('executions'),
              value:
                areExecutionsLoading || isExecutionsError
                  ? detail('unavailable')
                  : executionTotals.totalDocs,
            },
            {
              label: detail('failures'),
              value: strategy.consecutiveFailures,
              tone:
                strategy.consecutiveFailures > 0
                  ? ('destructive' as const)
                  : ('success' as const),
            },
          ]}
        />

        <AgentWorkflowRunDialog
          strategy={strategy}
          binding={workflowBinding}
          isLoadingBinding={isLoadingBinding}
          isOpen={workflowDialogOpen}
          isSubmitting={isSubmittingWorkflow}
          onOpenChange={setWorkflowDialogOpen}
          onSubmit={handleSubmitWorkflow}
        />

        {requestedOpportunityId && (
          <AgentOpportunityPanel
            requestedOpportunityId={requestedOpportunityId}
            opportunities={opportunities}
            pageTotals={opportunityPageTotals}
            selectedOpportunity={selectedOpportunity}
            isOpportunitiesLoading={isOpportunitiesLoading}
          />
        )}

        <AgentActivitySection
          agentId={agentId}
          hasOlderExecutions={executionTotals.totalPages > 1}
          executions={executions}
          isExecutionsError={isExecutionsError}
          isExecutionsLoading={areExecutionsLoading}
          key={`activity-${collectionScope.organizationId}-${collectionScope.brandId}-${agentId}`}
          runHistory={strategy.runHistory ?? []}
        />
      </div>
    </Container>
  );
}

export default function AgentDetailPage(
  props: Parameters<typeof AgentDetailPageContent>[0],
) {
  const scope = useCollectionScope();
  return (
    <Suspense fallback={null}>
      <AgentDetailPageContent
        key={`${scope.organizationId}-${scope.brandId}-${props.agentId}`}
        {...props}
      />
    </Suspense>
  );
}
