'use client';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES, ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isBrandResourceReady,
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import { useVisiblePolling } from '@hooks/ui/use-visible-polling/use-visible-polling';
import type { CollectionOverflowAction } from '@props/ui/collection/collection.props';
import {
  AgentStrategiesService,
  type AgentStrategy,
  type AgentStrategyWorkflowBinding,
  type RunAgentStrategyWorkflowInput,
} from '@services/automation/agent-strategies.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import CollectionList from '@ui/collection/CollectionList';
import CollectionSection from '@ui/collection/CollectionSection';
import CollectionView from '@ui/collection/CollectionView';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { ListRow } from '@ui/lists/list-row/ListRow';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { formatDistanceToNow } from 'date-fns';
import {
  CirclePause,
  CirclePlay,
  Play,
  Store,
  UserPlus,
  Users,
  Workflow,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAgentStrategies } from '@/features/agents/hooks/agent-strategies/use-agent-strategies';
import { getLimitPercentUsed } from '@/features/agents/limit-share.helper';
import type {
  AgentHubActionsProps,
  AgentHubFactsProps,
  AgentHubRowProps,
  AgentHubStatusBadgeProps,
} from '@/features/automation/props/agent-hub.props';
import { useOpenAgentConversation } from '@/hooks/agent/use-open-agent-conversation/use-open-agent-conversation';
import AddAgentDialog from './AddAgentDialog';
import AgentWorkflowRunDialog from './AgentWorkflowRunDialog';
import { isPausedForLowCredits, isPausedWithoutBrand } from './agent-pause';
import { getAgentTypeIcon, getAgentTypeLabel } from './agent-type-display';
import { buildContentAgentSetupPrompt } from './content-agent-prompts';

/** Per-viewer list/grid preference key for this collection. */

/** `?add=library` opens the marketplace; any other value opens the conversation. */
const MARKETPLACE_ADD_INTENT = 'library';

/** Cadence for refreshing agent run state while the tab is in front. */
const AGENT_HUB_POLL_INTERVAL_MS = 30_000;

/** Your agents lists the most recently run healthy agents, not the whole team. */
const YOUR_AGENTS_LIMIT = 5;

const AGENT_HUB_SKELETON_COUNT = 3;

const FACT_SEPARATOR = ' · ';

/**
 * `consecutiveFailures` resets to 0 on every successful run, so any positive
 * count means the most recent run failed.
 */
function hasFailedLastRun(strategy: AgentStrategy): boolean {
  return strategy.consecutiveFailures > 0;
}

function isNeedingAttention(strategy: AgentStrategy): boolean {
  return (
    !strategy.isActive ||
    isPausedForLowCredits(strategy) ||
    hasFailedLastRun(strategy)
  );
}

function compareLastRunDescending(
  left: AgentStrategy,
  right: AgentStrategy,
): number {
  return (
    new Date(right.lastRunAt ?? 0).getTime() -
    new Date(left.lastRunAt ?? 0).getTime()
  );
}

function AgentHubFacts({ section, strategy }: AgentHubFactsProps) {
  const translate = useTranslations('pages.automation.agentHub');
  const facts: string[] = [];

  if (section === 'all') {
    const typeLabel = getAgentTypeLabel(strategy.agentType);
    if (typeLabel) {
      facts.push(typeLabel);
    }
  }

  if (section === 'all' && strategy.brand) {
    facts.push(translate('card.brand', { brand: strategy.brand.label }));
  }

  if (strategy.lastRunAt) {
    facts.push(
      translate('card.lastRun', {
        time: formatDistanceToNow(new Date(strategy.lastRunAt), {
          addSuffix: true,
        }),
      }),
    );
  }

  if (section === 'all') {
    facts.push(
      translate('card.dailyLimit', {
        percent: getLimitPercentUsed(
          strategy.creditsUsedToday,
          strategy.dailyCreditBudget,
        ),
      }),
    );

    const workflow =
      strategy.preferredWorkflowTemplateId || strategy.preferredWorkflowId;
    if (workflow) {
      facts.push(translate('card.workflow', { workflow }));
    }
  }

  return <span className="min-w-0 truncate">{facts.join(FACT_SEPARATOR)}</span>;
}

function getNeedsYouAction(
  strategy: AgentStrategy,
): AgentHubActionsProps['primaryAction'] {
  if (!strategy.isActive) return 'activate';
  return isPausedForLowCredits(strategy) ? 'topUp' : 'runNow';
}

/** Labels why an agent needs you; healthy agents carry no badge. */
function AgentHubStatusBadge({ strategy }: AgentHubStatusBadgeProps) {
  const translate = useTranslations('pages.automation.agentHub');

  if (!isNeedingAttention(strategy)) {
    return null;
  }

  if (isPausedWithoutBrand(strategy)) {
    return (
      <Badge status="paused">{translate('status.pausedWithoutBrand')}</Badge>
    );
  }

  if (!strategy.isActive) {
    return (
      <Badge status="paused">
        {hasFailedLastRun(strategy)
          ? translate('status.pausedAfterFailures', {
              count: strategy.consecutiveFailures,
            })
          : translate('status.paused')}
      </Badge>
    );
  }

  if (isPausedForLowCredits(strategy)) {
    return (
      <Badge status="paused">{translate('status.pausedLowCredits')}</Badge>
    );
  }

  return <Badge status="failed">{translate('status.lastRunFailed')}</Badge>;
}

/** The status badge, when there is one, followed by the fact line. */
function AgentHubMeta({ section, strategy }: AgentHubFactsProps) {
  return (
    <>
      {section === 'yours' ? null : <AgentHubStatusBadge strategy={strategy} />}
      <AgentHubFacts section={section} strategy={strategy} />
    </>
  );
}

function AgentHubActions({
  onRunNow,
  onRunWorkflow,
  onToggle,
  primaryAction,
  strategy,
}: AgentHubActionsProps) {
  const settingsHref = useSettingsHref();
  const translate = useTranslations('pages.automation.agentHub');

  const runNowAction: CollectionOverflowAction = {
    icon: <CirclePlay className="size-4" />,
    id: 'run-now',
    label: translate('runNow'),
    onSelect: () => {
      void onRunNow(strategy.id);
    },
  };
  const runWorkflowAction: CollectionOverflowAction = {
    icon: <Workflow className="size-4" />,
    id: 'run-workflow',
    label: translate('runWorkflow'),
    onSelect: () => onRunWorkflow(strategy),
  };
  const toggleAction: CollectionOverflowAction = {
    icon: strategy.isActive ? (
      <CirclePause className="size-4" />
    ) : (
      <Play className="size-4" />
    ),
    id: 'toggle-active',
    label: strategy.isActive ? translate('pause') : translate('activate'),
    onSelect: () => {
      void onToggle(strategy.id, !strategy.isActive);
    },
  };

  if (primaryAction === 'topUp') {
    return (
      <CollectionItemActions
        overflow={[runNowAction, runWorkflowAction, toggleAction]}
        primary={
          <BuyerOnly>
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            >
              <Link href={settingsHref(APP_ROUTES.SETTINGS.CREDITS)}>
                {translate('topUp')}
              </Link>
            </Button>
          </BuyerOnly>
        }
      />
    );
  }

  const isActivatePrimary = primaryAction === 'activate';

  return (
    <CollectionItemActions
      overflow={
        isActivatePrimary
          ? [runNowAction, runWorkflowAction]
          : [runWorkflowAction, toggleAction]
      }
      primary={
        isActivatePrimary ? (
          <Button
            icon={<Play className="size-4" />}
            label={translate('activate')}
            onClick={() => onToggle(strategy.id, true)}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
        ) : (
          <Button
            icon={<CirclePlay className="size-4" />}
            label={translate('runNow')}
            onClick={() => onRunNow(strategy.id)}
            size={ButtonSize.SM}
            tooltip={translate('runNowTooltip')}
            variant={ButtonVariant.SECONDARY}
          />
        )
      }
    />
  );
}

function AgentHubRow({
  onRunNow,
  onRunWorkflow,
  onToggle,
  section,
  strategy,
}: AgentHubRowProps) {
  const { href } = useOrgUrl();
  const Icon = getAgentTypeIcon(strategy.agentType);

  return (
    <ListRow
      data-testid={`agent-row-${section}-${strategy.id}`}
      density={section === 'all' ? 'comfortable' : 'compact'}
      leading={
        <span className="flex size-8 shrink-0 items-center justify-center text-foreground/70">
          <Icon className="size-4" />
        </span>
      }
      meta={<AgentHubMeta section={section} strategy={strategy} />}
      title={
        <Link
          className="hover:underline"
          href={href(`${APP_ROUTES.AUTOMATION.AGENTS}/${strategy.id}`)}
        >
          {strategy.label}
        </Link>
      }
      trailing={
        <AgentHubActions
          onRunNow={onRunNow}
          onRunWorkflow={onRunWorkflow}
          onToggle={onToggle}
          primaryAction={
            section === 'needsYou' ? getNeedsYouAction(strategy) : 'runNow'
          }
          strategy={strategy}
        />
      }
    />
  );
}

export default function AgentHubPage() {
  const translate = useTranslations('pages.automation.agentHub');
  const translateTotal = useTranslations('ui.listTotals');
  const collectionScope = useCollectionScope();
  const { brandId, isReady, organizationId, pageScope } = collectionScope;
  const isBrandReady = isBrandResourceReady(collectionScope);
  const searchParams = useSearchParams();
  const currentPage = Number(searchParams.get('page')) || 1;
  const isFetchReady = isCollectionFetchReady({
    brandId,
    isReady,
    organizationId,
    pageScope,
  });
  // The "all agents" list is server-paged; "Needs you" and "Your agents" are
  // derived from every strategy so an agent on page 2 never goes unnoticed.
  const {
    error,
    strategies: pagedStrategies,
    pageTotals,
    isLoading,
    refresh: refreshPage,
  } = useAgentStrategies({
    ...toBrandListParams({ brandId }),
    enabled: isFetchReady,
    limit: ITEMS_PER_PAGE,
    page: currentPage,
  });
  const { strategies: allStrategies, refresh: refreshAll } = useAgentStrategies(
    {
      ...toBrandListParams({ brandId }),
      enabled: isFetchReady,
    },
  );
  const refresh = useCallback(async () => {
    await Promise.all([refreshPage(), refreshAll()]);
  }, [refreshAll, refreshPage]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await refresh();
    } finally {
      setIsRefreshing(false);
    }
  }, [refresh]);
  const notificationsService = NotificationsService.getInstance();
  const pathname = usePathname();
  const router = useRouter();
  const { href } = useOrgUrl();

  const getService = useAuthedService((token: string) =>
    AgentStrategiesService.getInstance(token),
  );

  const [workflowDialogOpen, setWorkflowDialogOpen] = useState(false);
  const [selectedStrategy, setSelectedStrategy] =
    useState<AgentStrategy | null>(null);
  const [workflowBinding, setWorkflowBinding] =
    useState<AgentStrategyWorkflowBinding | null>(null);
  const [isLoadingBinding, setIsLoadingBinding] = useState(false);
  const [isSubmittingWorkflow, setIsSubmittingWorkflow] = useState(false);
  const [isMarketplaceOpen, setIsMarketplaceOpen] = useState(false);
  const addIntent = searchParams.get('add');
  const openAgentConversation = useOpenAgentConversation();

  // use-effect-audit: ignore consumes the one-shot ?add= intent and removes it from the route
  useEffect(() => {
    if (!addIntent || !brandId) {
      return;
    }

    if (addIntent === MARKETPLACE_ADD_INTENT) {
      setIsMarketplaceOpen(true);
    } else {
      openAgentConversation(buildContentAgentSetupPrompt(brandId));
    }
    router.replace(pathname, { scroll: false });
  }, [addIntent, brandId, openAgentConversation, pathname, router]);

  useVisiblePolling(refresh, { intervalMs: AGENT_HUB_POLL_INTERVAL_MS });

  const needsYouAgents = useMemo(
    () => allStrategies.filter(isNeedingAttention),
    [allStrategies],
  );

  const yourAgents = useMemo(
    () =>
      allStrategies
        .filter(
          (strategy) =>
            !isNeedingAttention(strategy) && Boolean(strategy.lastRunAt),
        )
        .sort(compareLastRunDescending)
        .slice(0, YOUR_AGENTS_LIMIT),
    [allStrategies],
  );

  const handleToggle = useCallback(
    async (id: string, isActive: boolean) => {
      try {
        const service = await getService();
        await service.setActive(id, isActive);
        await refresh();
        notificationsService.success('Agent status updated');
      } catch (error) {
        logger.error('Failed to toggle agent', { error });
        notificationsService.error('Failed to update agent status');
      }
    },
    [getService, refresh, notificationsService],
  );

  const handleRunNow = useCallback(
    async (id: string) => {
      try {
        const service = await getService();
        await service.runNow(id);
        notificationsService.success('Agent run triggered');
      } catch (error) {
        logger.error('Failed to trigger agent run', { error });
        notificationsService.error('Failed to trigger run');
      }
    },
    [getService, notificationsService],
  );

  const handleOpenWorkflow = useCallback(
    async (strategy: AgentStrategy) => {
      setSelectedStrategy(strategy);
      setWorkflowDialogOpen(true);
      setWorkflowBinding(null);
      setIsLoadingBinding(true);
      try {
        const service = await getService();
        const binding = await service.getWorkflowBinding(strategy.id);
        setWorkflowBinding(binding);
      } catch (error) {
        logger.error('Failed to load workflow binding', { error });
        notificationsService.error('Could not load workflow binding');
      } finally {
        setIsLoadingBinding(false);
      }
    },
    [getService, notificationsService],
  );

  const handleSubmitWorkflow = useCallback(
    async (input: RunAgentStrategyWorkflowInput) => {
      if (!selectedStrategy) {
        return;
      }
      setIsSubmittingWorkflow(true);
      try {
        const service = await getService();
        const result = await service.runWorkflow(selectedStrategy.id, input);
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
        const message = getJsonApiErrorMessage(error, 'Failed to run workflow');
        notificationsService.error(message);
      } finally {
        setIsSubmittingWorkflow(false);
      }
    },
    [getService, href, notificationsService, refresh, router, selectedStrategy],
  );

  const handleOpenAddAgent = useCallback(() => {
    if (!brandId) {
      return;
    }
    openAgentConversation(buildContentAgentSetupPrompt(brandId));
  }, [brandId, openAgentConversation]);

  const hasStrategies = pagedStrategies.length > 0 || allStrategies.length > 0;
  // A failed poll keeps showing the agents already loaded; only a failure
  // with nothing to show replaces the collection with the error.
  const hasLoadError = error !== null && !isLoading && !hasStrategies;
  const isEmpty = !isLoading && !hasLoadError && !hasStrategies;

  const actionHandlers = {
    onRunNow: handleRunNow,
    onRunWorkflow: handleOpenWorkflow,
    onToggle: handleToggle,
  };

  return (
    <Container
      label="Agents"
      icon={Users}
      refresh={
        <ButtonRefresh
          isRefreshing={isRefreshing}
          onClick={() => void handleRefresh()}
        />
      }
      right={
        isEmpty || isLoading ? undefined : (
          <SubbarControls
            primaryAction={
              <Button
                icon={<UserPlus className="size-4" />}
                isDisabled={!isBrandReady || !brandId}
                label="Add agent"
                onClick={handleOpenAddAgent}
                variant={ButtonVariant.DEFAULT}
              />
            }
            secondaryActions={
              <Button
                icon={<Store className="size-4" />}
                isDisabled={!isBrandReady || !brandId}
                label={translate('browseMarketplace')}
                onClick={() => setIsMarketplaceOpen(true)}
                variant={ButtonVariant.SECONDARY}
              />
            }
          />
        )
      }
    >
      {isEmpty ? (
        <EmptyState
          icon={Users}
          title={translate('empty.title')}
          description={translate('empty.description')}
          actions={
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <Button
                label="Add your first agent"
                variant={ButtonVariant.DEFAULT}
                icon={<UserPlus className="size-4" />}
                isDisabled={!isBrandReady || !brandId}
                onClick={handleOpenAddAgent}
              />
              <Button
                icon={<Store className="size-4" />}
                isDisabled={!isBrandReady || !brandId}
                label={translate('browseMarketplace')}
                onClick={() => setIsMarketplaceOpen(true)}
                variant={ButtonVariant.SECONDARY}
              />
            </div>
          }
        />
      ) : (
        <div className="flex flex-col gap-8">
          <CollectionSection
            data-testid="agent-hub-section-needs-you"
            isCountVisible
            itemCount={needsYouAgents.length}
            title={translate('sections.needsYou')}
          >
            <CollectionList>
              {needsYouAgents.map((strategy) => (
                <AgentHubRow
                  key={strategy.id}
                  section="needsYou"
                  strategy={strategy}
                  {...actionHandlers}
                />
              ))}
            </CollectionList>
          </CollectionSection>

          <CollectionSection
            data-testid="agent-hub-section-yours"
            itemCount={yourAgents.length}
            title={translate('sections.yours')}
          >
            <CollectionList>
              {yourAgents.map((strategy) => (
                <AgentHubRow
                  key={strategy.id}
                  section="yours"
                  strategy={strategy}
                  {...actionHandlers}
                />
              ))}
            </CollectionList>
          </CollectionSection>

          <CollectionSection
            data-testid="agent-hub-section-all"
            error={
              hasLoadError ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span>{translate('loadError')}</span>
                  <Button
                    label={translate('retry')}
                    onClick={() => void refresh()}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.SECONDARY}
                  />
                </div>
              ) : undefined
            }
            isCountVisible
            isLoading={isLoading}
            itemCount={pagedStrategies.length}
            title={translate('sections.all')}
          >
            <CollectionView
              data-testid="agent-hub-collection"
              getItemKey={(strategy) => strategy.id}
              isLoading={isLoading}
              items={pagedStrategies}
              renderListItem={(strategy) => (
                <AgentHubRow
                  section="all"
                  strategy={strategy}
                  {...actionHandlers}
                />
              )}
              skeletonCount={AGENT_HUB_SKELETON_COUNT}
            />
          </CollectionSection>
          <AutoPagination
            showTotal
            totalLabel={translateTotal('agents', {
              count: pageTotals.totalDocs,
            })}
            totals={pageTotals}
          />
        </div>
      )}

      <AddAgentDialog
        isOpen={isMarketplaceOpen}
        onCreated={refresh}
        onOpenChange={setIsMarketplaceOpen}
      />

      <AgentWorkflowRunDialog
        strategy={selectedStrategy}
        binding={workflowBinding}
        isLoadingBinding={isLoadingBinding}
        isOpen={workflowDialogOpen}
        isSubmitting={isSubmittingWorkflow}
        onOpenChange={setWorkflowDialogOpen}
        onSubmit={handleSubmitWorkflow}
      />
    </Container>
  );
}
