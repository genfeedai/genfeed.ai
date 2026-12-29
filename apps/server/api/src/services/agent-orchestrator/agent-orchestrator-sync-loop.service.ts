import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { AgentAutoModelResolverService } from '@api/services/agent-orchestrator/agent-auto-model-resolver.service';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { AgentCodedMotionAvailabilityService } from '@api/services/agent-orchestrator/agent-coded-motion-availability.service';
import { AgentCompletionCardBuilderService } from '@api/services/agent-orchestrator/agent-completion-card-builder.service';
import { AgentOrchestratorContextService } from '@api/services/agent-orchestrator/agent-orchestrator-context.service';
import { AgentOrchestratorTurboRunService } from '@api/services/agent-orchestrator/agent-orchestrator-turbo-run.service';
import { AgentThreadEventRecorderService } from '@api/services/agent-orchestrator/agent-thread-event-recorder.service';
import {
  AgentTurnRoundRunnerService,
  assertAgentCreditBudget,
} from '@api/services/agent-orchestrator/agent-turn-round-runner.service';
import { AGENT_MAX_TOOL_ROUNDS } from '@api/services/agent-orchestrator/constants/agent-credit-costs.constant';
import { getAgentTypeConfig } from '@api/services/agent-orchestrator/constants/agent-type-config.constant';
import type {
  AgentChatContext,
  AgentChatRequest,
  AgentChatResult,
} from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import type {
  SyncAssistantMessage,
  SyncChatLoopParams,
  SyncChatMessages,
  SyncChatTools,
  SyncLoopState,
} from '@api/services/agent-orchestrator/interfaces/agent-orchestrator-sync-loop.interface';
import type {
  AgentToolRoundState,
  AgentToolRoundStrategy,
} from '@api/services/agent-orchestrator/interfaces/agent-turn-round-runner.interface';
import { resolveAgentAutoRoutingRound } from '@api/services/agent-orchestrator/utils/agent-auto-routing-round.util';
import { normalizeFinalAssistantContent } from '@api/services/agent-orchestrator/utils/agent-final-content.util';
import {
  type AgentLlmRoundResult,
  runReservedAgentLlmRound,
} from '@api/services/agent-orchestrator/utils/agent-llm-round-reservation.util';
import {
  AgentRunCancelledError,
  isAgentRunCancelled,
  runAgentModelRequest,
} from '@api/services/agent-orchestrator/utils/agent-model-request.util';
import { saveAgentReply } from '@api/services/agent-orchestrator/utils/agent-persisted-response-metadata.util';
import { toPersistedToolCalls } from '@api/services/agent-orchestrator/utils/agent-persisted-tool-calls.util';
import {
  AGENT_WRAP_UP_INSTRUCTION,
  isAgentWrapUpRound,
} from '@api/services/agent-orchestrator/utils/agent-round-budget.util';
import { buildAgentSyncResponseMetadata } from '@api/services/agent-orchestrator/utils/agent-sync-response-metadata.util';
import {
  extractThreadEnvelope,
  maybeUpdateThreadTitle,
} from '@api/services/agent-orchestrator/utils/agent-thread-title.util';
import { takeThreadTitle } from '@api/services/agent-orchestrator/utils/agent-thread-title-tag.util';
import {
  buildAgentChatCompletionParams,
  buildToolDefinitions,
  mergeAllowedTools,
  resolveBlockedTools,
  TURBO_RUN_SCOPED_ALLOWED_TOOLS,
} from '@api/services/agent-orchestrator/utils/agent-tool-definitions.util';
import { createTurnToolset } from '@api/services/agent-orchestrator/utils/agent-tool-discovery.util';
import {
  AGENT_UNPRODUCED_DRAFTS_INSTRUCTION,
  claimsUnproducedDrafts,
} from '@api/services/agent-orchestrator/utils/agent-unproduced-drafts.util';
import { sanitizeAgentOutputText } from '@api/services/agent-orchestrator/utils/sanitize-agent-output.util';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import type { OpenRouterChatCompletionResponse } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { SkillRuntimeService } from '@api/services/skill-runtime/skill-runtime.service';
import type { CuratedActionName } from '@genfeedai/actions';
import { AgentMessageRole, type RouterPriority } from '@genfeedai/contracts';
import type { AgentAutoRoutingResolution } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

@Traced()
@Injectable()
export class AgentOrchestratorSyncLoopService {
  constructor(
    private readonly llmDispatcher: LlmDispatcherService,
    private readonly agentChatModelRegistry: AgentChatModelRegistryService,
    private readonly agentThreadsService: AgentThreadsService,
    private readonly agentMessagesService: AgentMessagesService,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly turnRoundRunner: AgentTurnRoundRunnerService,
    private readonly turboRunService: AgentOrchestratorTurboRunService,
    private readonly contextService: AgentOrchestratorContextService,
    private readonly completionCardBuilder: AgentCompletionCardBuilderService,
    private readonly threadEventRecorder: AgentThreadEventRecorderService,
    private readonly autoModelResolver: AgentAutoModelResolverService,
    private readonly codedMotionAvailability: AgentCodedMotionAvailabilityService,
    private readonly workflowExecutionsService: WorkflowExecutionsService,
    @Optional()
    private readonly skillRuntimeService?: SkillRuntimeService,
  ) {}

  private async reserveSyncChatRound(input: {
    context: AgentChatContext;
    defaultModelKey: string;
    dispatchedModel: string;
    generationPriority: RouterPriority;
    latestAutoRouting: AgentAutoRoutingResolution | undefined;
    latestProviderUsage: OpenRouterChatCompletionResponse['usage'];
    maximumRoundCredits: number;
    messages: Parameters<typeof buildAgentChatCompletionParams>[0]['messages'];
    model: string;
    round: number;
    seedTitle: string;
    source: AgentChatRequest['source'];
    terminalContent: string | undefined;
    threadId: string;
    toolChoice: 'auto' | 'none';
    tools: Parameters<typeof buildAgentChatCompletionParams>[0]['tools'];
    turnCost: number;
    userContent: string;
  }): Promise<Omit<AgentLlmRoundResult, 'providerCostUsd'>> {
    if (input.terminalContent) {
      return {
        credits: 0,
        response: {
          choices: [
            {
              finish_reason: 'stop',
              message: { content: input.terminalContent, role: 'assistant' },
            },
          ],
          id: `terminal-tool-${input.context.executionId ?? input.threadId}`,
          usage: input.latestProviderUsage,
        },
      };
    }
    return runReservedAgentLlmRound({
      actorUserId: input.context.userId,
      brandId: input.context.scope?.brandId,
      credits: this.creditsUtilsService,
      executionId: input.context.executionId,
      idempotencyKey: `${input.context.executionId ?? input.threadId}:agent-llm-round:${input.round}`,
      maximumCredits: input.maximumRoundCredits,
      organizationId: input.context.organizationId,
      pricer: this.agentChatModelRegistry,
      requestedModel: input.dispatchedModel,
      run: async () => {
        const chatParams = buildAgentChatCompletionParams({
          autoAllowedModelKeys:
            await this.agentChatModelRegistry.getAutoAllowedModelKeys(),
          defaultModelKey: input.defaultModelKey,
          dispatchModelKey: input.latestAutoRouting?.dispatchModelKey,
          isWebSearchNeeded: input.latestAutoRouting?.isWebSearchNeeded,
          messages: input.messages,
          model: input.model,
          prompt: input.userContent,
          prioritize: input.generationPriority,
          seedTitle: input.seedTitle,
          sessionId: input.threadId,
          source: input.source,
          toolChoice: input.toolChoice,
          tools: input.tools,
        });
        return runAgentModelRequest(
          this.workflowExecutionsService,
          input.context,
          (signal) =>
            this.llmDispatcher.chatCompletion(
              { ...chatParams, signal },
              input.context.organizationId,
              {
                brandId: input.context.scope?.brandId,
                runId: input.context.executionId,
                threadId: input.threadId,
                userId: input.context.userId,
              },
            ),
        );
      },
      waived: input.turnCost === 0,
    });
  }

  async executeSynchronousChatLoop(
    params: SyncChatLoopParams,
  ): Promise<AgentChatResult> {
    const { context, threadId, generationPriority, model, policy, request } =
      params;
    const toolRoundState: AgentToolRoundState = {
      allocatedCredits: context.allocatedCredits ?? 0,
      artifactMetadata: [],
      highestRiskLevel: 'low',
      latestUiBlocks: null,
      reviewRequired: false,
      toolCalls: [],
      totalCreditsUsed: 0,
      uiActions: [],
    };
    // Credits accrue per completed round, not per turn: a turn that burns
    // N tool rounds costs N rounds of inference and has to bill like it.
    const loopState: SyncLoopState = {
      actualModels: new Set<string>(),
      generatedTitle: null,
      // Auto-routing decision inputs (#4865): the tier depends on how the turn
      // has behaved so far, not only on the opening message.
      hasPreviousRoundUsedTools: false,
      latestAutoRouting: undefined,
      latestProviderUsage: {
        completion_tokens: 0,
        prompt_tokens: 0,
        total_tokens: 0,
      },
      roundCredits: 0,
      terminalContent: undefined,
    };

    await this.threadEventRecorder.recordThreadTurnStarted({
      context,
      model,
      runId: context.executionId,
      source: request.source,
      threadId,
    });

    try {
      const { allowedToolNames, messages, tools } =
        await this.prepareSyncTurnInputs(params);
      const toolset = createTurnToolset(tools);
      let round = 0;
      let hasRequestedUnproducedDrafts = false;

      while (round < AGENT_MAX_TOOL_ROUNDS || loopState.terminalContent) {
        round++;

        const { defaultModelKey, response } =
          await this.executeSyncInferenceRound({
            loopState,
            messages,
            params,
            round,
            toolRoundState,
            tools: toolset.roundTools(),
          });

        const choice = response.choices[0];
        if (!choice) {
          throw new Error('No response from LLM');
        }

        const assistantMessage = takeThreadTitle(
          choice.message,
          loopState,
          params.seedTitle,
        );
        const toolCalls = assistantMessage.tool_calls;
        loopState.hasPreviousRoundUsedTools = Boolean(toolCalls?.length);

        if (!toolCalls || toolCalls.length === 0) {
          if (
            !hasRequestedUnproducedDrafts &&
            claimsUnproducedDrafts(
              sanitizeAgentOutputText(assistantMessage.content || ''),
              toolRoundState.toolCalls,
              toolRoundState.uiActions,
            )
          ) {
            hasRequestedUnproducedDrafts = true;
            await loopState.pendingReply?.settleIntermediate();
            loopState.pendingReply = undefined;
            messages.push(
              { content: assistantMessage.content ?? '', role: 'assistant' },
              { content: AGENT_UNPRODUCED_DRAFTS_INSTRUCTION, role: 'system' },
            );
            continue;
          }
          return await this.finalizeSyncTurn({
            assistantMessage,
            defaultModelKey,
            loopState,
            params,
            response,
            toolRoundState,
          });
        }

        toolRoundState.totalCreditsUsed +=
          await this.settleAccruedTurnCredits(loopState);
        const toolRoundResult = await this.turnRoundRunner.executeToolRound({
          allowedToolNames,
          assistantContent: assistantMessage.content,
          attachmentUrls: request.attachments?.map((a) => a.url),
          context,
          generationPriority,
          messages,
          model,
          policy,
          source: request.source,
          state: toolRoundState,
          strategy: this.buildSyncToolRoundStrategy(context, threadId),
          thinkingModel: policy.thinkingModelOverride ?? model,
          threadId,
          toolCalls,
          toolset,
        });
        loopState.terminalContent = toolRoundResult.terminalContent;
      }

      // Overflowing the round budget still consumed every one of those rounds
      // at the provider — settle them before surfacing the failure, or a turn
      // that runs away is the cheapest turn on the platform.
      await this.settleAccruedTurnCredits(loopState);

      throw new Error(
        `Agent exceeded maximum tool-calling rounds (${AGENT_MAX_TOOL_ROUNDS})`,
      );
    } catch (error: unknown) {
      toolRoundState.totalCreditsUsed +=
        await this.settleAccruedTurnCredits(loopState);
      if (error instanceof AgentRunCancelledError) throw error;
      await this.threadEventRecorder.recordRunFailed({
        context,
        error: error instanceof Error ? error.message : 'Unknown error',
        runId: context.executionId,
        threadId,
      });
      throw error;
    }
  }

  private async settleAccruedTurnCredits(
    loopState: SyncLoopState,
  ): Promise<number> {
    const creditsToSettle = loopState.roundCredits;
    // A settlement failure must not make the outer catch retry a possibly
    // committed ledger write. Every settlement path is terminal.
    loopState.roundCredits = 0;

    return creditsToSettle;
  }

  private async prepareSyncTurnInputs(params: SyncChatLoopParams): Promise<{
    allowedToolNames: Set<CuratedActionName>;
    messages: SyncChatMessages;
    tools: SyncChatTools;
  }> {
    const { context, threadId, request, resolvedMemories } = params;
    let resolvedSystemPrompt = params.systemPromptOverride;
    if (context.campaignId) {
      resolvedSystemPrompt = await this.contextService.injectCampaignContext(
        context.campaignId,
        context.organizationId,
        resolvedSystemPrompt,
      );
    }

    const { messages: recentMessages, compressedContext } =
      await this.contextService.resolveThreadMessages(
        threadId,
        context.organizationId,
        context.scope,
      );
    const isCodedMotionAvailable =
      await this.codedMotionAvailability.isAvailableForTurn([
        request.content,
        ...recentMessages.map((message) => message.content),
      ]);
    const history = this.contextService.buildMessageHistory(
      recentMessages,
      resolvedSystemPrompt,
      resolvedMemories,
      request.attachments,
      compressedContext,
      isCodedMotionAvailable,
    );
    const typeConfig = request.agentType
      ? getAgentTypeConfig(request.agentType)
      : null;
    // Merge skill tool overrides into the base tool set (additive).
    // When agentType is unset, pass undefined to preserve unrestricted toolset
    // instead of [] which would wipe all base tools.
    const syncBaseTools =
      this.skillRuntimeService && context.resolvedSkills?.length
        ? (this.skillRuntimeService.mergeSkillToolOverrides(
            typeConfig?.defaultTools,
            context.resolvedSkills,
          ) as CuratedActionName[] | undefined)
        : typeConfig?.defaultTools;
    const tools = buildToolDefinitions(
      mergeAllowedTools(
        syncBaseTools,
        request.source !== 'proactive' &&
          this.turboRunService.isTurboRunIntent(request.content)
          ? TURBO_RUN_SCOPED_ALLOWED_TOOLS
          : undefined,
      ),
      resolveBlockedTools(isCodedMotionAvailable),
    );
    const allowedToolNames = new Set(
      tools.map((tool) => tool.function.name as CuratedActionName),
    );

    return { allowedToolNames, messages: [...history], tools };
  }

  private async executeSyncInferenceRound(input: {
    loopState: SyncLoopState;
    messages: SyncChatMessages;
    params: SyncChatLoopParams;
    round: number;
    toolRoundState: AgentToolRoundState;
    tools: SyncChatTools;
  }): Promise<{
    defaultModelKey: string;
    response: OpenRouterChatCompletionResponse;
  }> {
    const { loopState, messages, params, round, toolRoundState, tools } = input;
    const { context, threadId, generationPriority, model, request } = params;
    const { seedTitle, turnCost } = params;
    const { terminalContent } = loopState;
    const isTerminalCompletion = Boolean(terminalContent);
    const isWrapUpRound =
      !isTerminalCompletion && isAgentWrapUpRound(round, AGENT_MAX_TOOL_ROUNDS);
    if (isWrapUpRound) {
      messages.push({ content: AGENT_WRAP_UP_INSTRUCTION, role: 'system' });
    }
    const maximumRoundCredits =
      terminalContent || turnCost === 0
        ? 0
        : await this.agentChatModelRegistry.getMaximumRoundCredits(
            model,
            context.organizationId,
          );
    if (!terminalContent)
      assertAgentCreditBudget(
        context,
        toolRoundState.totalCreditsUsed +
          toolRoundState.allocatedCredits +
          loopState.roundCredits,
        maximumRoundCredits,
      );
    const { defaultModelKey, dispatchedModel, resolution } =
      await resolveAgentAutoRoutingRound({
        context,
        hasPreviousRoundUsedTools: loopState.hasPreviousRoundUsedTools,
        hasToolsAvailable: tools.length > 0,
        isTerminalRound: isTerminalCompletion,
        latestUserMessage: request.content,
        model,
        modelRegistry: this.agentChatModelRegistry,
        previous: loopState.latestAutoRouting,
        prioritize: generationPriority,
        resolver: this.autoModelResolver,
        roundNumber: round,
        source: request.source,
        threadId,
      });
    loopState.latestAutoRouting = resolution;
    const reservedRound = await this.reserveSyncChatRound({
      context,
      defaultModelKey,
      dispatchedModel,
      generationPriority,
      latestAutoRouting: loopState.latestAutoRouting,
      latestProviderUsage: loopState.latestProviderUsage,
      maximumRoundCredits,
      messages,
      model,
      round,
      seedTitle,
      source: request.source,
      terminalContent,
      threadId,
      toolChoice: isWrapUpRound ? 'none' : 'auto',
      tools,
      turnCost,
      userContent: request.content,
    });
    if (await isAgentRunCancelled(this.workflowExecutionsService, context))
      throw new AgentRunCancelledError();
    const response = reservedRound.response;
    loopState.terminalContent = undefined;
    if (!isTerminalCompletion) {
      loopState.pendingReply = reservedRound.pendingReply;
      loopState.latestProviderUsage = response.usage;
      const actualModel = await this.turnRoundRunner.recordAgentResponseModel({
        actualModels: Array.from(loopState.actualModels),
        context,
        requestedModel: model,
        responseModel: response.model,
        executionId: context.executionId,
        source: request.source,
        threadId,
      });
      loopState.actualModels.add(actualModel);
      loopState.roundCredits += reservedRound.credits;
    }

    return { defaultModelKey, response };
  }

  private async finalizeSyncTurn(input: {
    assistantMessage: SyncAssistantMessage;
    defaultModelKey: string;
    loopState: SyncLoopState;
    params: SyncChatLoopParams;
    response: OpenRouterChatCompletionResponse;
    toolRoundState: AgentToolRoundState;
  }): Promise<AgentChatResult> {
    const { assistantMessage, defaultModelKey, loopState, params } = input;
    const { response, toolRoundState } = input;
    const { context, threadId, model, request } = params;
    const { resolvedMemories, seedTitle } = params;
    const threadEnvelope = extractThreadEnvelope({
      assistantContent: sanitizeAgentOutputText(assistantMessage.content || ''),
      prompt: request.content,
      seedTitle,
      taggedTitle: loopState.generatedTitle,
    });
    const normalizedContent = normalizeFinalAssistantContent(
      threadEnvelope.content,
      toolRoundState.toolCalls,
      toolRoundState.uiActions,
    );
    const citations = await this.turnRoundRunner.finalizeKnowledgeCitations(
      normalizedContent.content,
      toolRoundState,
      context,
    );
    const content = citations.content;

    toolRoundState.totalCreditsUsed +=
      await this.settleAccruedTurnCredits(loopState);

    await maybeUpdateThreadTitle({
      agentThreadsService: this.agentThreadsService,
      context,
      seedTitle,
      threadId,
      title: threadEnvelope.title,
    });

    const memoryEntriesForResponse =
      this.contextService.buildMemoryEntriesForResponse(resolvedMemories);
    const memoryInfluence =
      this.contextService.buildMemoryInfluenceMetadata(resolvedMemories);
    const reasoning = assistantMessage.reasoning_content ?? null;
    const enhancedUiActions =
      this.completionCardBuilder.buildAssistantUiActions({
        reviewRequired: toolRoundState.reviewRequired,
        toolCalls: toolRoundState.toolCalls,
        uiActions: toolRoundState.uiActions,
      });
    const assistantMetadata = buildAgentSyncResponseMetadata({
      actualModels: Array.from(loopState.actualModels),
      approvedPlan: params.approvedPlan,
      autoRouting: loopState.latestAutoRouting,
      context,
      defaultModelKey,
      enhancedUiActions,
      isFallbackContent: normalizedContent.isFallback,
      citationMetadata: citations.metadata,
      memoryEntries: memoryEntriesForResponse,
      memoryInfluence,
      model,
      reasoning,
      request,
      toolRoundState,
    });

    const creditsRemaining = await saveAgentReply(
      this.agentMessagesService,
      this.creditsUtilsService,
      loopState.pendingReply,
      {
        activeRunId: context.executionId,
        brandId: context.scope?.brandId,
        content,
        metadata: assistantMetadata,
        organizationId: context.organizationId,
        role: AgentMessageRole.ASSISTANT,
        room: threadId,
        toolCalls: toPersistedToolCalls(toolRoundState.toolCalls),
        userId: context.userId,
      },
      response.usage,
    );
    await this.threadEventRecorder.recordAssistantFinalized({
      content,
      context,
      metadata: assistantMetadata,
      runId: context.executionId,
      threadId,
    });
    await this.threadEventRecorder.recordRunCompleted({
      context,
      detail: 'Agent completed',
      runId: context.executionId,
      threadId,
    });

    return {
      creditsRemaining,
      creditsUsed: toolRoundState.totalCreditsUsed,
      message: {
        content,
        metadata: assistantMetadata,
        role: 'assistant',
      },
      threadId,
      toolCalls: toolRoundState.toolCalls,
    };
  }

  private buildSyncToolRoundStrategy(
    context: AgentChatContext,
    threadId: string,
  ): AgentToolRoundStrategy {
    return {
      logParseErrors: true,
      onToolCompleted: async (event) => {
        await this.threadEventRecorder.recordToolCompleted({
          context,
          durationMs: event.durationMs,
          error: event.summary.error,
          runId: context.executionId,
          status: event.summary.status,
          threadId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
        });
      },
      onToolStarted: async (event) => {
        await this.threadEventRecorder.recordToolStarted({
          context,
          parameters: event.parameters,
          runId: context.executionId,
          threadId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
        });
      },
      onUiBlocks: async (event) => {
        await this.threadEventRecorder.recordUiBlocksUpdated({
          blockIds: event.blockIds,
          blocks: event.blocks,
          context,
          operation: event.operation,
          runId: context.executionId,
          threadId,
        });
      },
    };
  }
}
