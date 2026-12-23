import type { AgentStrategyDocument } from '@api/collections/agent-strategies/schemas/agent-strategy.schema';
import type { AgentStrategyOpportunityDocument } from '@api/collections/agent-strategies/schemas/agent-strategy-opportunity.schema';
import { AgentStrategyReportType } from '@api/collections/agent-strategies/schemas/agent-strategy-policy.schema';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import {
  strategyId as getStrategyId,
  strategyOrganizationId as getStrategyOrganizationId,
  resolveCreditShare,
  selectPlannedFormats,
  strategyBrandId,
} from '@api/collections/agent-strategies/services/agent-strategy-autopilot.helpers';
import type {
  AgentStrategyPerformanceSnapshot,
  BudgetPacingState,
  CadenceDraftGenerator,
  ExecuteRunResult,
} from '@api/collections/agent-strategies/services/agent-strategy-autopilot.types';
import { AgentStrategyAutopilotExecutionService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-execution.service';
import { AgentStrategyAutopilotPerformanceService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-performance.service';
import { AgentStrategyAutopilotPlanningService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-planning.service';
import {
  getCadenceDemand,
  resolveCadencePolicy,
  resolveEffectivePostsPerWeek,
  resolveVideosPerDay,
} from '@api/collections/agent-strategies/services/agent-strategy-cadence.util';
import { AgentStrategyOpportunitiesService } from '@api/collections/agent-strategies/services/agent-strategy-opportunities.service';
import { AgentStrategyWorkflowRunService } from '@api/collections/agent-strategies/services/agent-strategy-workflow-run.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  type PaginationQueryDto,
  resolvePageWindow,
} from '@api/helpers/dto/pagination-query.dto';
import type { PaginatedResult } from '@api/helpers/utils/paginated-result/paginated-result.util';
import { GENERATE_CONTENT_TEXT_CREDITS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable, Optional } from '@nestjs/common';

export type {
  AgentStrategyPerformanceSnapshot,
  BudgetPacingState,
} from '@api/collections/agent-strategies/services/agent-strategy-autopilot.types';

@Traced()
@Injectable()
export class AgentStrategyAutopilotService {
  constructor(
    private readonly agentStrategiesService: AgentStrategiesService,
    private readonly opportunitiesService: AgentStrategyOpportunitiesService,
    private readonly performanceService: AgentStrategyAutopilotPerformanceService,
    private readonly planningService: AgentStrategyAutopilotPlanningService,
    private readonly executionService: AgentStrategyAutopilotExecutionService,
    @Optional()
    private readonly workflowRunService?: AgentStrategyWorkflowRunService,
    @Optional()
    private readonly logger?: LoggerService,
  ) {}

  /**
   * Refreshes the strategy's opportunities, then returns one database page of
   * the open ones, highest priority first.
   */
  async listStrategyOpportunities(
    strategyIdValue: string,
    organizationId: string,
    query?: PaginationQueryDto,
  ): Promise<PaginatedResult<AgentStrategyOpportunityDocument>> {
    const strategy = await this.requireStrategy(
      strategyIdValue,
      organizationId,
    );
    const { limit, page } = resolvePageWindow(query);
    await this.planningService.collectOpportunities(strategy);
    return this.opportunitiesService.listOpenPageByStrategy(
      getStrategyId(strategy),
      getStrategyOrganizationId(strategy),
      { limit, page },
    );
  }

  getPerformanceSnapshot(
    strategyIdValue: string,
    organizationId: string,
  ): Promise<AgentStrategyPerformanceSnapshot> {
    return this.performanceService.getPerformanceSnapshot(
      strategyIdValue,
      organizationId,
    );
  }

  /**
   * The manual "report now" path. A strategy with no brand reports on every
   * brand, and a brand-limited request would store a partial total.
   */
  async generateStrategyReport(
    strategyIdValue: string,
    organizationId: string,
    reportType: AgentStrategyReportType = 'daily',
  ) {
    if (getBrandLimit()) {
      const strategy = await this.requireStrategy(
        strategyIdValue,
        organizationId,
      );
      if (!strategyBrandId(strategy)) {
        throw new ForbiddenException(
          'This report covers the whole organization. Ask an owner or admin.',
        );
      }
    }
    return this.performanceService.generateStrategyReport(
      strategyIdValue,
      organizationId,
      reportType,
    );
  }

  async executeQueuedRun(input: {
    creditBudget?: number;
    draftGenerator?: CadenceDraftGenerator;
    defaultModel?: string;
    organizationId: string;
    runId: string;
    strategyId: string;
    userId: string;
  }): Promise<ExecuteRunResult> {
    const strategy = await this.requireStrategy(
      input.strategyId,
      input.organizationId,
    );
    const cadencePolicy = resolveCadencePolicy(strategy);
    if (cadencePolicy.separate && !input.draftGenerator)
      throw new Error(
        'Configured cadence requires the billable workflow draft generator.',
      );

    if (!cadencePolicy.separate) {
      const workflowResult = await this.tryRunPreferredWorkflow(
        strategy,
        input,
      );
      if (workflowResult) return workflowResult;
    }

    const pacing = this.planningService.computeBudgetPacingState(strategy);
    if (input.creditBudget !== undefined)
      pacing.remainingDailyBudget = Math.min(
        pacing.remainingDailyBudget,
        input.creditBudget,
      );

    await this.opportunitiesService.expireStaleOpportunities(strategy);
    const discovered = selectPlannedFormats(
      strategy,
      await this.planningService.refreshOpportunities(strategy, true),
    );
    const opportunities = cadencePolicy.separate
      ? this.quoteCadenceOpportunities(discovered)
      : discovered;
    const { remainingSlots, postingDemand } = await this.resolveRunSlots(
      strategy,
      opportunities.length,
    );
    const selected = this.planningService
      .selectOpportunities(
        strategy,
        opportunities,
        pacing,
        cadencePolicy.separate,
      )
      .slice(0, remainingSlots);

    if (selected.length === 0) {
      return {
        contentGenerated: 0,
        creditsUsed: 0,
        summary:
          'No autopilot opportunities were selected because pacing or policy constraints blocked execution.',
      };
    }

    let generatedCount = 0;
    let creditsUsed = 0;
    for (const [index, opportunity] of selected.entries()) {
      const executable = cadencePolicy.separate
        ? {
            ...opportunity,
            metadata: {
              ...opportunity.metadata,
              cadencePurpose:
                generatedCount < postingDemand ? 'posting-target' : 'reserve',
            },
          }
        : opportunity;
      const runBudget = this.remainingRunBudget(pacing, creditsUsed);
      const result = await this.executionService.executeOpportunity(
        strategy,
        executable,
        input.userId,
        input.defaultModel,
        input.draftGenerator,
        runBudget,
        resolveCreditShare(runBudget, selected.slice(index)),
      );
      generatedCount += result.contentGenerated;
      creditsUsed += result.creditsUsed;
    }

    await this.agentStrategiesService.patch(input.strategyId, {
      expectedSpendToDate: pacing.expectedSpendToDate,
      ...(!cadencePolicy.separate
        ? {
            monthToDateCreditsUsed:
              (strategy.monthToDateCreditsUsed ?? 0) + creditsUsed,
          }
        : {}),
      reserveTrendBudgetRemaining: Math.max(
        0,
        pacing.reserveTrendBudgetRemaining -
          selected
            .filter((item) => item.sourceType === 'trend')
            .reduce((sum, item) => sum + item.estimatedCreditCost, 0),
      ),
    } as unknown as Parameters<AgentStrategiesService['patch']>[1]);

    const reportType: AgentStrategyReportType = strategy.reportingPolicy
      ?.dailyDigestEnabled
      ? 'daily'
      : 'weekly';
    await this.performanceService.generateStrategyReport(
      input.strategyId,
      input.organizationId,
      reportType,
    );

    return {
      contentGenerated: generatedCount,
      creditsUsed,
      summary: `Autopilot processed ${selected.length} opportunities and generated ${generatedCount} content items.`,
    };
  }

  /**
   * Prefer the bound deterministic workflow when the strategy has a workflow
   * pin. Returns null when there is no pin or the workflow fill fails, so the
   * caller falls through to the skill/opportunity path.
   */
  private async tryRunPreferredWorkflow(
    strategy: AgentStrategyDocument,
    input: { organizationId: string; strategyId: string; userId: string },
  ): Promise<ExecuteRunResult | null> {
    const preferredWorkflowId =
      typeof strategy.preferredWorkflowId === 'string'
        ? strategy.preferredWorkflowId.trim()
        : '';
    const preferredTemplateId =
      typeof strategy.preferredWorkflowTemplateId === 'string'
        ? strategy.preferredWorkflowTemplateId.trim()
        : '';
    if (
      !this.workflowRunService ||
      !(preferredWorkflowId || preferredTemplateId)
    )
      return null;

    try {
      const topic =
        Array.isArray(strategy.topics) && strategy.topics[0]
          ? String(strategy.topics[0])
          : strategy.label;
      const workflowResult = await this.workflowRunService.run(
        input.strategyId,
        input.organizationId,
        input.userId,
        { topic: topic || undefined },
      );
      return {
        contentGenerated: 1,
        creditsUsed: 0,
        summary: `Workflow-backed autopilot started execution ${workflowResult.executionId} on workflow ${workflowResult.workflowId}.`,
      };
    } catch (error) {
      this.logger?.warn('Workflow-backed autopilot failed; using skills', {
        error,
        strategyId: input.strategyId,
      });
      return null;
    }
  }

  private async resolveRunSlots(
    strategy: AgentStrategyDocument,
    opportunityCount: number,
  ): Promise<{ remainingSlots: number; postingDemand: number }> {
    const policy = resolveCadencePolicy(strategy);
    if (resolveVideosPerDay(strategy) > 0) {
      const slots = await this.performanceService.getDailyVideoSlots(strategy);
      return { remainingSlots: slots, postingDemand: slots };
    }
    if (policy.separate) {
      const status = await this.performanceService.getCadenceStatus(strategy);
      const demand = getCadenceDemand(policy, status);
      return {
        remainingSlots: status.truncated ? 0 : Math.min(5, demand.generation),
        postingDemand: demand.posting,
      };
    }
    const target = resolveEffectivePostsPerWeek(strategy);
    if (!target || target <= 0)
      return { remainingSlots: opportunityCount, postingDemand: 0 };
    const cadence =
      await this.performanceService.getPublishingCadence(strategy);
    return {
      remainingSlots: Math.max(
        0,
        Math.min(target - cadence.week, Math.ceil(target / 7) - cadence.today),
      ),
      postingDemand: 0,
    };
  }

  private remainingRunBudget(pacing: BudgetPacingState, spent: number): number {
    return Math.max(
      0,
      Math.min(
        pacing.remainingDailyBudget,
        pacing.remainingWeeklyBudget,
        pacing.remainingMonthlyBudget,
      ) - spent,
    );
  }

  private quoteCadenceOpportunities(
    opportunities: AgentStrategyOpportunityDocument[],
  ): AgentStrategyOpportunityDocument[] {
    return opportunities.map((item) =>
      item.formatCandidates[0] === 'text'
        ? { ...item, estimatedCreditCost: GENERATE_CONTENT_TEXT_CREDITS }
        : item,
    );
  }

  private async requireStrategy(
    strategyIdValue: string,
    organizationId: string,
  ): Promise<AgentStrategyDocument> {
    const strategy = await this.agentStrategiesService.findOneById(
      strategyIdValue,
      organizationId,
    );
    if (!strategy) {
      throw new NotFoundException('Strategy');
    }
    return strategy;
  }
}
