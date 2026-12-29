import { type AgentCampaignDocument } from '@api/collections/agent-campaigns/schemas/agent-campaign.schema';
import { AgentCampaignsService } from '@api/collections/agent-campaigns/services/agent-campaigns.service';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import { AutonomousProducerInstallService } from '@api/collections/workflows/autonomous-producers/autonomous-producer-install.service';
import type { WorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { describeRefusedDispatches } from '@api/services/agent-campaign/campaign-dispatch.util';
import { isOrchestratorAgentType } from '@api/services/agent-orchestrator/constants/agent-type.constants';
import { AgentRuntimeService } from '@api/services/agent-runtime/agent-runtime.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { IAgentCampaignStatusResponse } from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
} from '@nestjs/common';

@Traced()
@Injectable()
export class AgentCampaignExecutionService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly logger: LoggerService,
    private readonly agentCampaignsService: AgentCampaignsService,
    private readonly agentStrategiesService: AgentStrategiesService,
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => AgentRuntimeService))
    private readonly agentRuntimeService: AgentRuntimeService,
    private readonly autonomousProducerInstallService: AutonomousProducerInstallService,
  ) {}

  /**
   * Execute a campaign: validate, set status=active, trigger each agent strategy.
   *
   * Campaigns hold no actor of their own: their turns run through the agent
   * strategies, which carry the schedule actor. `schedulePrincipal` is the
   * authenticated user or API key starting the campaign; it becomes the actor of
   * every strategy this start activates. A strategy that was already active keeps
   * the actor it has, so starting a campaign never re-labels someone else's.
   */
  async execute(
    campaignId: string,
    organizationId: string,
    userId: string,
    schedulePrincipal?: WorkflowSchedulePrincipal | null,
  ): Promise<AgentCampaignDocument> {
    const campaign = await this.agentCampaignsService.findOneById(
      campaignId,
      organizationId,
    );

    if (!campaign) {
      throw new NotFoundException({
        message: `Campaign ${campaignId} not found in organization ${organizationId}`,
      });
    }

    if (campaign.status === 'active') {
      throw new BadRequestException('Campaign is already active');
    }

    if (campaign.status === 'completed') {
      throw new BadRequestException('Cannot execute a completed campaign');
    }

    const now = new Date();
    const updated = await this.agentCampaignsService.patch(
      campaignId,
      {
        nextOrchestratedAt: now,
        organizationId,
        status: 'active',
      },
      ['agents'],
    );

    if (!updated) {
      throw new NotFoundException({
        message: `Failed to update campaign ${campaignId}`,
      });
    }

    // Starting a campaign is the explicit opt-in to the campaign producers:
    // install their workflows so due and triggered campaigns keep running
    // without a manual catalog step.
    if (schedulePrincipal) {
      await this.autonomousProducerInstallService.installOnOptIn({
        organizationId,
        principal: schedulePrincipal,
        producer: 'campaigns',
      });
    }

    const refused: AgentCreditLimitError[] = [];
    for (const agentId of campaign.agents) {
      try {
        const strategyId = agentId.toString();
        const strategy = await this.agentStrategiesService.findOneById(
          strategyId,
          organizationId,
        );

        if (!strategy) {
          this.logger.warn(
            `${this.constructorName} strategy ${strategyId} not found, skipping`,
            { campaignId },
          );
          continue;
        }

        if (!strategy.isActive) {
          await this.agentStrategiesService.setActive(
            strategyId,
            organizationId,
            true,
            schedulePrincipal,
          );
        }

        // Orchestrator strategies are driven by the workflow-backed scanner,
        // not by an immediate run on campaign start.
        if (isOrchestratorAgentType(strategy.agentType)) {
          this.logger.log(
            `${this.constructorName} leaving orchestrator strategy ${strategyId} to workflow scanner`,
            { campaignId, strategyId },
          );
          continue;
        }

        const objective =
          campaign.brief || `Execute campaign: ${campaign.label}`;
        const creditBudget =
          typeof strategy.dailyCreditBudget === 'number'
            ? strategy.dailyCreditBudget
            : undefined;

        await this.agentRuntimeService.startTurn({
          agentType:
            typeof strategy.agentType === 'string'
              ? strategy.agentType
              : undefined,
          autonomyMode:
            typeof strategy.autonomyMode === 'string'
              ? strategy.autonomyMode
              : undefined,
          brandId: campaign.brandId ?? undefined,
          campaignId,
          creditBudget,
          // Live "start campaign" click from AgentCampaignsController — #5271.
          dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
          label: `Campaign run: ${campaign.label} - ${strategy.label}`,
          model:
            typeof strategy.model === 'string' ? strategy.model : undefined,
          objective,
          organizationId,
          strategyId,
          threadTitle: `${campaign.label ?? 'Campaign'} · ${strategy.label ?? strategyId}`,
          userId,
        });

        this.logger.log(
          `${this.constructorName} started runtime turn for strategy ${strategyId}`,
          { campaignId, strategyId },
        );
      } catch (error: unknown) {
        if (error instanceof AgentCreditLimitError) {
          refused.push(error);
          continue;
        }
        this.logger.error(
          `${this.constructorName} failed to trigger strategy ${agentId.toString()}`,
          error,
        );
      }
    }

    if (refused.length > 0) {
      await this.recordRefused(campaignId, organizationId, refused);
    }

    this.logger.log(`${this.constructorName} campaign ${campaignId} executed`, {
      agentCount: campaign.agents.length,
      campaignId,
    });

    return updated;
  }

  /** The campaign stays active: a later cycle picks these agents up again. */
  private async recordRefused(
    campaignId: string,
    organizationId: string,
    refused: AgentCreditLimitError[],
  ): Promise<void> {
    await this.agentCampaignsService.patch(campaignId, {
      lastOrchestrationSummary: describeRefusedDispatches(
        refused.map(({ message, strategyId }) => ({
          skippedReason: message,
          strategyId,
        })),
      ),
      organizationId,
    });
  }

  /**
   * Pause a campaign: set status=paused, pause associated strategies
   */
  async pause(
    campaignId: string,
    organizationId: string,
  ): Promise<AgentCampaignDocument> {
    const campaign = await this.agentCampaignsService.findOneById(
      campaignId,
      organizationId,
    );

    if (!campaign) {
      throw new NotFoundException({
        message: `Campaign ${campaignId} not found in organization ${organizationId}`,
      });
    }

    if (campaign.status !== 'active') {
      throw new BadRequestException('Only active campaigns can be paused');
    }

    const updated = await this.agentCampaignsService.patch(
      campaignId,
      {
        nextOrchestratedAt: null,
        organizationId,
        status: 'paused',
      },
      ['agents'],
    );

    if (!updated) {
      throw new NotFoundException({
        message: `Failed to update campaign ${campaignId}`,
      });
    }

    for (const agentId of campaign.agents) {
      try {
        const strategyId = agentId.toString();
        await this.agentStrategiesService.pauseStrategy(strategyId);
      } catch (error: unknown) {
        this.logger.error(
          `${this.constructorName} failed to pause strategy ${agentId.toString()}`,
          error,
        );
      }
    }

    this.logger.log(`${this.constructorName} campaign ${campaignId} paused`, {
      campaignId,
    });

    return updated;
  }

  /**
   * Atomically increment creditsUsed on the campaign.
   */
  async updateCreditsUsed(
    campaignId: string,
    organizationId: string,
    credits: number,
  ): Promise<void> {
    await this.agentCampaignsService.prisma.agentCampaign.updateMany({
      data: { creditsUsed: { increment: credits } },
      where: scopedWhere(organizationId, { id: campaignId }),
    });

    this.logger.log(
      `${this.constructorName} updated credits for campaign ${campaignId}`,
      { campaignId, credits },
    );
  }

  /**
   * Check content quota and auto-complete campaign if reached
   */
  async checkQuota(
    campaignId: string,
    organizationId: string,
  ): Promise<boolean> {
    const campaign = await this.agentCampaignsService.findOneById(
      campaignId,
      organizationId,
    );

    if (campaign?.status !== 'active') {
      return false;
    }

    if (
      campaign.creditsAllocated > 0 &&
      campaign.creditsUsed >= campaign.creditsAllocated
    ) {
      await this.agentCampaignsService.prisma.agentCampaign.updateMany({
        data: {
          nextOrchestratedAt: null,
          status: 'completed',
        },
        where: scopedWhere(organizationId, { id: campaignId }),
      });

      this.logger.log(
        `${this.constructorName} campaign ${campaignId} auto-completed — credit budget reached`,
        { campaignId },
      );

      return true;
    }

    return false;
  }

  /**
   * Get campaign execution status
   */
  async getStatus(
    campaignId: string,
    organizationId: string,
  ): Promise<IAgentCampaignStatusResponse> {
    const campaign = await this.agentCampaignsService.findOneById(
      campaignId,
      organizationId,
    );

    if (!campaign) {
      throw new NotFoundException({
        message: `Campaign ${campaignId} not found in organization ${organizationId}`,
      });
    }

    const agentIds = campaign.agents.map((agentId) => agentId.toString());
    const agentsRunning =
      agentIds.length > 0
        ? await this.prisma.agentStrategy.count({
            where: scopedWhere(organizationId, {
              id: { in: agentIds },
              isActive: true,
            }),
          })
        : 0;

    // A campaign accumulates executions, each with many node results. Count
    // the completed ones in SQL instead of loading every execution with them.
    const contentProduced = await this.prisma.workflowExecutionNodeResult.count(
      {
        where: {
          execution: { is: scopedWhere(organizationId, { campaignId }) },
          organizationId,
          status: 'COMPLETED',
        },
      },
    );
    const status =
      campaign.status === 'active' ||
      campaign.status === 'completed' ||
      campaign.status === 'paused'
        ? campaign.status
        : 'draft';

    return {
      agentsRunning,
      campaignId,
      contentProduced,
      contentQuota: campaign.contentQuota,
      creditsAllocated: campaign.creditsAllocated ?? 0,
      creditsUsed: campaign.creditsUsed ?? 0,
      status,
    };
  }
}
