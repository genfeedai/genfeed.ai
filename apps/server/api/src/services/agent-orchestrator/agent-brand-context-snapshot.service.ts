import { BrandsService } from '@api/collections/brands/services/brands.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AgentContextAssemblyService } from '@api/services/agent-context-assembly/agent-context-assembly.service';
import { BRAND_CONTEXT_CHARACTER_BUDGET } from '@api/services/agent-context-assembly/brand-context-budget.util';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { AgentCodedMotionAvailabilityService } from '@api/services/agent-orchestrator/agent-coded-motion-availability.service';
import { AgentOrchestratorContextService } from '@api/services/agent-orchestrator/agent-orchestrator-context.service';
import type { ResolvedAgentTurnContext } from '@api/services/agent-orchestrator/interfaces/agent-turn-context.interface';
import {
  buildLayerStatus,
  buildSnapshotLayers,
  readBrandAgentConfig,
  toSnapshotBudget,
  toSnapshotMemories,
  toSnapshotSkills,
} from '@api/services/agent-orchestrator/utils/agent-brand-context-snapshot.util';
import type {
  IAgentBrandContextBudget,
  IAgentBrandContextModel,
  IAgentBrandContextSnapshot,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface AgentBrandContextSnapshotParams {
  brandId: string;
  organizationId: string;
  /** Optional preview message; empty assembles a neutral turn. */
  query?: string;
  userId: string;
}

const MAX_PREVIEW_QUERY_LENGTH = 500;

/**
 * Read-only view of what the chat agent is given about a brand. It runs the
 * chat turn's own assembly (`AgentOrchestratorContextService.resolveTurnContext`)
 * for a threadless turn in the requested brand, then renders the result for
 * inspection. Nothing here persists: no thread, message, or credit is written.
 */
@Traced()
@Injectable()
export class AgentBrandContextSnapshotService {
  constructor(
    private readonly brandsService: BrandsService,
    private readonly contextService: AgentOrchestratorContextService,
    private readonly contextAssemblyService: AgentContextAssemblyService,
    private readonly agentChatModelRegistry: AgentChatModelRegistryService,
    private readonly codedMotionAvailability: AgentCodedMotionAvailabilityService,
  ) {}

  async buildSnapshot(
    params: AgentBrandContextSnapshotParams,
  ): Promise<IAgentBrandContextSnapshot> {
    const brand = await this.brandsService.findOneSelect(
      {
        id: params.brandId,
        isDeleted: false,
        organizationId: params.organizationId,
      },
      { agentConfig: true, description: true, label: true },
    );
    if (!brand) {
      throw new NotFoundException('Brand', params.brandId);
    }

    const query = (params.query ?? '')
      .trim()
      .slice(0, MAX_PREVIEW_QUERY_LENGTH);
    const turn = await this.contextService.resolveTurnContext(
      { brandId: params.brandId, content: query, source: 'agent' },
      { organizationId: params.organizationId, userId: params.userId },
    );

    const now = new Date();
    const isCodedMotionAvailable =
      await this.codedMotionAvailability.isAvailableForTurn([query]);
    const systemPrompt = this.contextService.renderSystemPrompt(
      turn.systemPrompt,
      now,
      isCodedMotionAvailable,
    );
    const memories = toSnapshotMemories(turn.memories, params.userId);
    const visibleMemoryIds = new Set(memories.map((memory) => memory.id));
    const memoryPrompt = this.contextService.buildMemoryPromptSections(
      turn.memories.filter((memory) => visibleMemoryIds.has(memory.id)),
    );
    const layers = buildSnapshotLayers(
      turn.brandContext,
      {
        brandName: brand.label || 'Unknown Brand',
        description: brand.description ?? undefined,
      },
      readBrandAgentConfig(brand.agentConfig),
    );
    const skills = toSnapshotSkills(turn.resolvedSkills);

    return {
      brandId: params.brandId,
      brandName: layers.identity.name,
      budget: this.buildBudget(turn),
      generatedAt: now.toISOString(),
      id: params.brandId,
      layerStatus: buildLayerStatus({
        layers,
        memoryCount: memories.length,
        memoryPrompt,
        skillCount: skills.length,
        systemPrompt,
      }),
      layers,
      layersUsed: turn.brandContext?.layersUsed ?? [],
      memories,
      memoryPrompt,
      model: await this.resolveModel(turn.model, params.organizationId),
      query,
      skills,
      systemPrompt,
    };
  }

  private buildBudget(
    turn: ResolvedAgentTurnContext,
  ): IAgentBrandContextBudget {
    // An empty base prompt renders just the brand-context block with the same
    // options and budget the chat turn applies.
    const report = turn.brandContext
      ? this.contextAssemblyService.renderSystemPrompt('', turn.brandContext, {
          replyStyle: turn.replyStyle,
        }).brandContext
      : null;
    return toSnapshotBudget(report, BRAND_CONTEXT_CHARACTER_BUDGET);
  }

  private async resolveModel(
    resolvedModel: string | undefined,
    organizationId: string,
  ): Promise<IAgentBrandContextModel> {
    const key =
      resolvedModel ?? (await this.agentChatModelRegistry.getDefaultModelKey());
    const [creditsPerRound, selectable] = await Promise.all([
      this.agentChatModelRegistry.getRoundCredits(key, organizationId),
      this.agentChatModelRegistry.listSelectable(organizationId),
    ]);
    const label = selectable.find((row) => row.key === key)?.label;
    return {
      creditsPerRound,
      key,
      ...(label ? { label } : {}),
    };
  }
}
