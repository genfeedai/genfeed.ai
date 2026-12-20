import { AgentCampaignsService } from '@api/collections/agent-campaigns/services/agent-campaigns.service';
import { type AgentMemoryDocument } from '@api/collections/agent-memories/schemas/agent-memory.schema';
import {
  type AgentFeedbackMemoryDocument,
  type AgentFeedbackMemoryInfluence,
  AgentMemoriesService,
} from '@api/collections/agent-memories/services/agent-memories.service';
import { type AgentMessageDocument } from '@api/collections/agent-messages/schemas/agent-message.schema';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { resolveEffectiveAgentExecutionConfig } from '@api/collections/brands/utils/brand-agent-config-resolution.util';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { AgentScopeContextService } from '@api/index';
import { AgentMessageBusService } from '@api/services/agent-campaign/agent-message-bus.service';
import { AgentContextAssemblyService } from '@api/services/agent-context-assembly/agent-context-assembly.service';
import type { AssembledBrandContext } from '@api/services/agent-context-assembly/interfaces/context-assembly.interface';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { AgentModelAccessService } from '@api/services/agent-orchestrator/agent-model-access.service';
import { AGENT_MASTER_THREAD_PROMPT } from '@api/services/agent-orchestrator/constants/agent-master-thread-prompt.constant';
import { AGENT_ORCHESTRATOR_SYSTEM_PROMPT } from '@api/services/agent-orchestrator/constants/agent-orchestrator-system-prompt.constant';
import { getAgentTypeConfig } from '@api/services/agent-orchestrator/constants/agent-type-config.constant';
import { BRAND_INTERVIEW_SYSTEM_PROMPT } from '@api/services/agent-orchestrator/constants/brand-interview-system-prompt.constant';
import { CODED_MOTION_PROMPT_LINE } from '@api/services/agent-orchestrator/constants/coded-motion-guidance.constant';
import type {
  AgentChatAttachment,
  AgentChatContext,
  AgentChatRequest,
} from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import type { ResolvedAgentExecutionPolicy } from '@api/services/agent-orchestrator/interfaces/agent-execution-policy.interface';
import type {
  AgentTurnSystemPromptInput,
  ResolvedAgentChatTurn,
  ResolvedAgentTurnContext,
} from '@api/services/agent-orchestrator/interfaces/agent-turn-context.interface';
import { composeAgentGuardrails } from '@api/services/agent-orchestrator/utils/agent-guardrail-compose.util';
import { buildPageContextPrompt } from '@api/services/agent-orchestrator/utils/agent-page-context.util';
import {
  applyAgentReplyStyle,
  buildAgentSystemPrompt,
} from '@api/services/agent-orchestrator/utils/agent-system-prompt.util';
import { renderTransferResultForHistory } from '@api/services/agent-orchestrator/utils/agent-transfer-result-history.util';
import {
  sanitizeAgentUntrustedInput,
  UNTRUSTED_USER_DATA_FRAMING,
} from '@api/services/agent-orchestrator/utils/agent-untrusted-content.util';
import { ThreadContextCompressorService } from '@api/services/agent-threading/services/thread-context-compressor.service';
import type { OpenRouterMessage } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { ConversationModelChoiceService } from '@api/services/router/conversation-model-choice.service';
import { SkillRuntimeService } from '@api/services/skill-runtime/skill-runtime.service';
import {
  AgentMessageRole,
  AgentThreadKind,
  AgentType,
} from '@genfeedai/contracts';
import type { ValidatedAgentScope } from '@genfeedai/contracts/interfaces';
import type {
  ResolvedRuntimeSkill,
  SkillSectionReceipt,
} from '@genfeedai/contracts/interfaces/ai';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

const WHITESPACE_RUNS_PATTERN = /\s+/g;

function buildGenerationModePrompt(
  mode: AgentChatRequest['generationMode'],
): string {
  if (mode === 'image') {
    return 'The operator explicitly selected Image mode for this turn (generationType=image). Generate the image directly in this turn using the available visual-generation tool. Do not ask for another confirmation. Do not choose video.';
  }
  if (mode === 'video') {
    return 'The operator explicitly selected Video mode for this turn (generationType=video). Generate the video directly in this turn using the available visual-generation tool. Do not ask for another confirmation. Do not choose image.';
  }
  return '';
}

/**
 * Interactive chat turns may ask one missing brand-context question in-flow.
 * The brand interview runs its own script and proactive runs have nobody to
 * answer.
 */
function isInFlowBrandQuestionTurn(request: AgentChatRequest): boolean {
  return (
    request.source !== 'proactive' &&
    request.agentType !== AgentType.BRAND_INTERVIEW
  );
}

@Traced()
@Injectable()
export class AgentOrchestratorContextService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly agentChatModelRegistry: AgentChatModelRegistryService,
    private readonly loggerService: LoggerService,
    private readonly agentThreadsService: AgentThreadsService,
    private readonly agentScopeContextService: AgentScopeContextService,
    private readonly agentMemoriesService: AgentMemoriesService,
    private readonly agentMessagesService: AgentMessagesService,
    private readonly contextAssemblyService: AgentContextAssemblyService,
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly agentStrategiesService: AgentStrategiesService,
    private readonly agentModelAccess: AgentModelAccessService,
    private readonly conversationModelChoice: ConversationModelChoiceService,
    @Optional()
    private readonly agentMessageBusService?: AgentMessageBusService,
    @Optional()
    private readonly agentCampaignsService?: AgentCampaignsService,
    @Optional()
    private readonly threadContextCompressorService?: ThreadContextCompressorService,
    @Optional()
    private readonly skillRuntimeService?: SkillRuntimeService,
  ) {}

  /**
   * The chat turn's resolution chokepoint: the shared turn context plus the
   * free-tier lock. An unsubscribed hosted org runs every turn (and every
   * sub-agent spawned through it) on the platform default model, and a locked
   * turn drops its thinking-model override.
   */
  async resolveSystemPromptAndModel(
    request: AgentChatRequest,
    context: AgentChatContext,
  ): Promise<ResolvedAgentChatTurn> {
    const {
      brandContext: _brandContext,
      replyStyle: _replyStyle,
      ...resolved
    } = await this.resolveTurnContext(request, context);
    const preferredModel =
      resolved.model ??
      (await this.agentChatModelRegistry.getDefaultModelKey());
    const model = await this.agentModelAccess.enforceModel(
      context.organizationId,
      preferredModel,
    );
    if (model === preferredModel) {
      return { ...resolved, model };
    }
    return {
      ...resolved,
      model,
      policy: { ...resolved.policy, thinkingModelOverride: null },
    };
  }

  /** The owner of a thread shared with the turn's sender, re-proved now (#9937). */
  resolveSharedThreadOwner(
    context: Pick<AgentChatContext, 'organizationId' | 'userId'>,
    threadId: string,
  ): Promise<string> {
    return this.agentScopeContextService.resolveCollaboratedThreadOwner(
      { organizationId: context.organizationId, userId: context.userId },
      threadId,
    );
  }

  /**
   * The single assembly path for a chat turn's context: scope, feedback
   * memories, brand context layers, skills, model, and system prompt. The
   * chat turn (`resolveSystemPromptAndModel`) and the read-only brand context
   * snapshot both call this, so what a user inspects is what the agent sees.
   */
  async resolveTurnContext(
    request: AgentChatRequest,
    context: AgentChatContext,
  ): Promise<ResolvedAgentTurnContext> {
    const strategy = context.strategyId
      ? await this.agentStrategiesService.findOneById(
          context.strategyId,
          context.organizationId,
        )
      : null;
    const agentTypeConfig = request.agentType
      ? getAgentTypeConfig(request.agentType)
      : null;
    const orgSettings = await this.organizationSettingsService.findOne({
      organizationId: context.organizationId,
    });
    const { policy: basePolicy, strategyModel } =
      resolveEffectiveAgentExecutionConfig({
        organizationSettings: orgSettings,
        strategy,
      });
    const preparedScope = await this.agentScopeContextService.prepareForTurn({
      expectedContextVersion: request.expectedContextVersion,
      organizationId: context.organizationId,
      isSharedCollaborationAllowed: true,
      policyBrandId: basePolicy.brandId,
      requestedBrandId: request.brandId,
      threadId: request.threadId,
      userId: context.userId,
      isApiKey: context.apiKeyContext?.isApiKey,
      apiKeyId: context.apiKeyContext?.apiKeyId,
      scopes: context.apiKeyContext?.scopes,
    });
    const policy: ResolvedAgentExecutionPolicy = {
      ...basePolicy,
      brandId:
        preparedScope.existingScope?.brandId ?? preparedScope.initialBrandId,
    };

    let thread: {
      kind?: string;
      systemPrompt?: string;
      memoryEntryIds?: string[];
    } | null = null;

    if (isEntityId(request.threadId)) {
      thread = (await this.agentThreadsService.findOne({
        id: request.threadId,
        organizationId: context.organizationId,
      })) as {
        kind?: string;
        systemPrompt?: string;
        memoryEntryIds?: string[];
      } | null;
    }

    const memories =
      await this.agentMemoriesService.getFeedbackMemoriesForGeneration(
        context.userId,
        context.organizationId,
        {
          brandId: policy.brandId,
          campaignId: context.campaignId,
          contentType: this.inferMemoryContentType(request.content),
          limit: 8,
          pinnedMemoryIds: thread?.memoryEntryIds,
          platform: policy.platform,
          query: request.content,
        },
      );

    const replyStyle = orgSettings?.agentReplyStyle;
    const [brandContext, { resolvedSkills, skillPromptSuffix }] =
      await Promise.all([
        this.loadTurnBrandContext(
          request,
          context,
          policy,
          thread?.systemPrompt,
        ),
        this.resolveTurnSkills(request, context, policy, strategy?.skillSlugs),
      ]);
    const systemPrompt = this.composeTurnSystemPrompt({
      agentTypeConfig,
      brandContext,
      brandId: policy.brandId,
      replyStyle,
      request,
      skillPromptSuffix,
      threadKind: thread?.kind,
      threadSystemPrompt: thread?.systemPrompt,
    });
    // Model precedence, first match wins:
    //   1. strategy.model — the agent strategy's explicit pin
    //   2. the conversation model picked in this thread
    //   3. organization agentPolicy.thinkingModelOverride (org-level override)
    //   4. Admin → Automation → Models text default (empty key → getDefaultModelKey)
    // Agent-type defaultModel is a seed fallback inside the registry, not a
    // pin that can hide the operator-owned catalog default.
    // A retired key has no successor: resolveModelKey and
    // resolveOverrideModelKey throw RetiredModelException so the run stops with
    // a clear message until the user picks a new model. The org-level override
    // goes through resolveOverrideModelKey rather than resolveModelKey: a stale
    // override (its model removed from the catalog after it was saved) falls
    // back to the platform default with a warning instead of dispatching a chat
    // turn on an unknown key.
    const pinnedModel =
      strategyModel ||
      (await this.conversationModelChoice.find('conversation', {
        organizationId: context.organizationId,
        threadId: request.threadId,
      }));
    const model = pinnedModel
      ? await this.agentChatModelRegistry.resolveModelKey(
          pinnedModel,
          undefined,
          context.organizationId,
        )
      : await this.agentChatModelRegistry.resolveOverrideModelKey(
          policy.thinkingModelOverride,
          context.organizationId,
        );

    return {
      brandContext,
      memories,
      model,
      policy,
      preparedScope,
      replyStyle,
      resolvedSkills,
      systemPrompt,
    };
  }

  /**
   * Main conversational agent: brandMemory + performancePatterns stay on
   * (#3019). Retrieval layers (#2460) turn on when the turn has a query so
   * pgvector knowledge and semantically close recent posts can ground the
   * reply. Empty knowledge stores remain a no-op inside assembleContext.
   */
  private async loadTurnBrandContext(
    request: AgentChatRequest,
    context: AgentChatContext,
    policy: ResolvedAgentExecutionPolicy,
    threadSystemPrompt: string | undefined,
  ): Promise<AssembledBrandContext | null> {
    const shouldLoadBrandContext =
      Boolean(policy.brandId) ||
      (!threadSystemPrompt && !request.systemPromptOverride);
    if (!shouldLoadBrandContext) {
      return null;
    }
    return this.contextAssemblyService.assembleContext({
      brandId: policy.brandId,
      layers: {
        brandGuidance: true,
        brandIdentity: true,
        brandMemory: true,
        missingBrandContext: isInFlowBrandQuestionTurn(request),
        performancePatterns: true,
        ragContext: true,
        recentPosts: true,
      },
      organizationId: context.organizationId,
      platform: policy.platform,
      query: request.content,
      threadId: isEntityId(request.threadId) ? request.threadId : undefined,
      userId: context.userId,
      isApiKey: context.apiKeyContext?.isApiKey,
      apiKeyId: context.apiKeyContext?.apiKeyId,
      scopes: context.apiKeyContext?.scopes,
    });
  }

  /**
   * Selects the turn's system prompt: brand interview, the
   * thread's or request's custom prompt, then the orchestrator base prompt
   * layered with brand context and reply style.
   */
  private composeTurnSystemPrompt(
    input: AgentTurnSystemPromptInput,
  ): string | undefined {
    const { agentTypeConfig, brandContext, replyStyle, request } = input;
    if (request.agentType === AgentType.BRAND_INTERVIEW) {
      return composeAgentGuardrails(BRAND_INTERVIEW_SYSTEM_PROMPT);
    }

    // The master delegates instead of generating, so a selected image/video
    // mode must not tell it to generate directly.
    const generationModePrompt =
      input.threadKind === AgentThreadKind.MASTER
        ? ''
        : buildGenerationModePrompt(request.generationMode);
    const pageContextPrompt = buildPageContextPrompt(
      request.pageContext,
      request.artifactReferences,
    );
    const customPrompt =
      input.threadSystemPrompt || request.systemPromptOverride;
    const masterPrompt =
      input.threadKind === AgentThreadKind.MASTER
        ? AGENT_MASTER_THREAD_PROMPT
        : '';

    if (customPrompt) {
      const prompt = [
        customPrompt,
        masterPrompt.trim(),
        input.skillPromptSuffix,
        generationModePrompt,
        pageContextPrompt,
      ]
        .filter(Boolean)
        .join('\n\n');
      return composeAgentGuardrails(prompt);
    }

    // The master delegates instead of writing content itself, so it skips the
    // platform-intent suffix (that fires only when no type suffix is set).
    const typeSuffix = [
      agentTypeConfig?.systemPromptSuffix,
      generationModePrompt,
      masterPrompt,
    ]
      .filter(Boolean)
      .join('\n\n');
    const basePrompt = buildAgentSystemPrompt({
      content: request.content,
      pageContextPrompt,
      skillPromptSuffix: input.skillPromptSuffix,
      typeSuffix: typeSuffix || undefined,
    });

    if (brandContext) {
      return composeAgentGuardrails(
        this.contextAssemblyService.buildSystemPrompt(
          basePrompt,
          brandContext,
          { replyStyle },
        ),
      );
    }

    if (replyStyle || typeSuffix) {
      return composeAgentGuardrails(
        applyAgentReplyStyle(basePrompt, replyStyle),
      );
    }

    return typeSuffix ? composeAgentGuardrails(basePrompt) : undefined;
  }

  /**
   * The system message text a turn sends: the resolved prompt, or the
   * guardrailed orchestrator default, with the date placeholder filled and
   * coded motion offered only while it can be rendered.
   */
  renderSystemPrompt(
    systemPrompt?: string,
    now: Date = new Date(),
    isCodedMotionAvailable = true,
  ): string {
    const prompt = (
      systemPrompt || composeAgentGuardrails(AGENT_ORCHESTRATOR_SYSTEM_PROMPT)
    ).replace('{{date}}', now.toISOString().split('T')[0]);
    return isCodedMotionAvailable
      ? prompt
      : prompt.replace(
          CODED_MOTION_PROMPT_LINE.available,
          CODED_MOTION_PROMPT_LINE.unavailable,
        );
  }

  buildMessageHistory(
    messages: AgentMessageDocument[],
    systemPromptOverride?: string,
    memories?: AgentMemoryDocument[],
    attachments?: AgentChatAttachment[],
    compressedThreadContext?: string,
    isCodedMotionAvailable = true,
  ): OpenRouterMessage[] {
    const systemPrompt = this.renderSystemPrompt(
      systemPromptOverride,
      undefined,
      isCodedMotionAvailable,
    );

    const history: OpenRouterMessage[] = [
      { content: systemPrompt, role: 'system' },
    ];

    if (memories && memories.length > 0) {
      const preview = this.buildMemoryPromptSections(memories);

      if (preview) {
        history.push({
          content: preview,
          role: 'system',
        });
      }
    }

    // Inject compressed thread context as a user message if available
    if (compressedThreadContext) {
      history.push({
        content: compressedThreadContext,
        role: 'user',
      });
    }

    // Messages are already limited by getRecentMessages() or getMessagesAfter()
    const lastUserIndex = this.findLastUserMessageIndex(messages);

    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      const transferResult = renderTransferResultForHistory(msg);
      if (transferResult) {
        history.push({ content: transferResult, role: 'user' });
        continue;
      }
      if (
        msg.role === AgentMessageRole.USER ||
        msg.role === AgentMessageRole.ASSISTANT
      ) {
        const isLatestUserMessage =
          i === lastUserIndex && msg.role === AgentMessageRole.USER;

        if (isLatestUserMessage && attachments?.length) {
          history.push({
            content: [
              {
                text: sanitizeAgentUntrustedInput(msg.content || ''),
                type: 'text',
              },
              ...attachments.map((a) => ({
                image_url: { url: a.url },
                type: 'image_url' as const,
              })),
            ],
            role: 'user',
          });
        } else {
          // The signed-in user's own turns are the principal's instructions:
          // sanitized (length cap, control chars, injection markers) but not
          // framed as quoted data. Third-party content stays fenced below.
          const content =
            msg.role === AgentMessageRole.USER
              ? sanitizeAgentUntrustedInput(msg.content || '')
              : msg.content || '';
          history.push({
            content,
            role: msg.role as 'user' | 'assistant',
          });
        }
      }
    }

    return history;
  }

  /**
   * Resolve messages and optional compressed context for a thread.
   * If compaction is available, returns windowed messages + compressed context.
   * Otherwise falls back to the standard getRecentMessages(20).
   *
   * A member collaborating in a thread another member owns gets only the
   * messages their own brand access reads, and no compressed summary: a summary
   * folds every brand's messages together, so it cannot be limited per brand
   * (#10256). The owner's own turns are unchanged.
   */
  async resolveThreadMessages(
    threadId: string,
    organizationId: string,
    scope?: ValidatedAgentScope,
  ): Promise<{
    messages: AgentMessageDocument[];
    compressedContext?: string;
  }> {
    const brandIds =
      scope?.threadOwnerUserId !== undefined &&
      scope.threadOwnerUserId !== scope.userId
        ? await this.agentScopeContextService.resolveCollaboratorHistoryBrandIds(
            scope,
            threadId,
          )
        : undefined;
    if (brandIds !== undefined) {
      return {
        messages: await this.agentMessagesService.getRecentMessages(
          threadId,
          20,
          organizationId,
          brandIds,
        ),
      };
    }

    if (!this.threadContextCompressorService) {
      return {
        messages: await this.agentMessagesService.getRecentMessages(
          threadId,
          20,
          organizationId,
        ),
      };
    }

    const state = await this.threadContextCompressorService.getStateOrCompact(
      threadId,
      organizationId,
    );

    if (!state) {
      return {
        messages: await this.agentMessagesService.getRecentMessages(
          threadId,
          20,
          organizationId,
        ),
      };
    }

    const windowMessages =
      await this.threadContextCompressorService.getWindowMessages(
        threadId,
        state.data.lastIncorporatedMessageId ?? '',
      );

    const compressedContext =
      this.threadContextCompressorService.renderStateAsUserMessage(
        state,
        windowMessages,
      );

    return { compressedContext, messages: windowMessages };
  }
  private findLastUserMessageIndex(messages: AgentMessageDocument[]): number {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === AgentMessageRole.USER) {
        return i;
      }
    }
    return -1;
  }
  buildMemoryEntriesForResponse(memoryEntries: AgentMemoryDocument[]) {
    return memoryEntries.map((memory) => {
      const timedMemory = memory as AgentMemoryDocument & { createdAt?: Date };
      const influence = this.readMemoryInfluence(memory);

      return {
        confidence: memory.confidence,
        content: memory.content,
        contentType: memory.contentType,
        createdAt: timedMemory.createdAt?.toISOString(),
        generationInfluence: influence,
        id: memory.id,
        importance: memory.importance,
        kind: memory.kind,
        platform: memory.platform,
        // The exact revision the answer was grounded on, so a later correction
        // does not change what an earlier answer is said to have used.
        revisionId: memory.currentRevisionId ?? null,
        scope: memory.scope,
        sourceContentId: memory.sourceContentId,
        sourceMessageId: memory.sourceMessageId,
        sourceType: memory.sourceType,
        sourceUrl: memory.sourceUrl,
        summary: memory.summary,
        tags: memory.tags ?? [],
      };
    });
  }

  buildMemoryInfluenceMetadata(memoryEntries: AgentMemoryDocument[]) {
    const entries = this.buildMemoryEntriesForResponse(memoryEntries)
      .filter((entry) => entry.generationInfluence)
      .map((entry) => ({
        confidence: entry.confidence,
        contentType: entry.contentType,
        id: entry.id,
        kind: entry.kind,
        platform: entry.platform,
        reasons: entry.generationInfluence?.reasons ?? [],
        revisionId: entry.revisionId,
        score: entry.generationInfluence?.score ?? 0,
        sourceType: entry.sourceType,
        summary: entry.summary || entry.content?.slice(0, 160),
      }));

    if (entries.length === 0) {
      return {
        entries: [],
        mode: 'new_exploration',
        rankingStrategy: [
          'platform',
          'contentType',
          'recency',
          'confidence',
          'performanceRelevance',
        ],
        summary:
          'No relevant prior feedback memory matched this generation request.',
      };
    }

    const winningCount = entries.filter((entry) =>
      ['pattern', 'winner', 'positive_example'].includes(String(entry.kind)),
    ).length;

    return {
      entries,
      mode: winningCount > 0 ? 'prior_winning_patterns' : 'prior_feedback',
      rankingStrategy: [
        'platform',
        'contentType',
        'recency',
        'confidence',
        'performanceRelevance',
        'queryTerms',
      ],
      summary: `Using ${entries.length} prior feedback ${
        entries.length === 1 ? 'memory' : 'memories'
      } before generation.`,
    };
  }

  /** Saved-memory block a turn injects as its own system message. */
  buildMemoryPromptSections(memories: AgentMemoryDocument[]): string {
    const sections = new Map<string, string[]>();
    const order = [
      'User Preferences',
      'Saved Instructions',
      'Winning Patterns',
      'Reference Examples',
      'Avoid These Patterns',
    ];

    for (const memory of memories) {
      const section = this.resolveMemorySection(memory);
      const line = this.formatMemoryLine(memory);

      if (!line) {
        continue;
      }

      const bucket = sections.get(section) ?? [];
      bucket.push(line);
      sections.set(section, bucket);
    }

    const rendered = order
      .filter((section) => sections.has(section))
      .map((section) => `## ${section}\n${sections.get(section)?.join('\n')}`)
      .join('\n\n');

    return rendered
      ? `Saved memory to consider:\n\n${UNTRUSTED_USER_DATA_FRAMING}\n\n${rendered}`
      : '';
  }

  private resolveMemorySection(memory: AgentMemoryDocument): string {
    switch (memory.kind) {
      case 'negative_example':
        return 'Avoid These Patterns';
      case 'winner':
      case 'pattern':
        return 'Winning Patterns';
      case 'reference':
      case 'positive_example':
        return 'Reference Examples';
      case 'preference':
        return 'User Preferences';
      default:
        return 'Saved Instructions';
    }
  }

  private formatMemoryLine(memory: AgentMemoryDocument): string {
    const base = sanitizeAgentUntrustedInput(
      (memory.summary || memory.content || '')
        .trim()
        .replace(WHITESPACE_RUNS_PATTERN, ' '),
    );

    if (!base) {
      return '';
    }

    const qualifiers: string[] = [];
    if (memory.contentType && memory.contentType !== 'generic') {
      qualifiers.push(memory.contentType);
    }
    if (memory.platform) {
      qualifiers.push(memory.platform);
    }
    if (memory.scope === 'brand') {
      qualifiers.push('brand');
    }

    const prefix = qualifiers.length ? `[${qualifiers.join(' / ')}] ` : '';
    const snippet = base.length > 220 ? `${base.slice(0, 217)}...` : base;
    const influence = this.readMemoryInfluence(memory);
    const topReason = influence?.reasons[0];
    const influenceSuffix = influence
      ? ` (score ${influence.score.toFixed(1)}${topReason ? `; ${topReason}` : ''})`
      : '';
    return `- ${prefix}${snippet}${influenceSuffix}`;
  }

  private readMemoryInfluence(
    memory: AgentMemoryDocument,
  ): AgentFeedbackMemoryInfluence | undefined {
    return (memory as Partial<AgentFeedbackMemoryDocument>).generationInfluence;
  }

  private inferMemoryContentType(content: string): string {
    const normalized = content.toLowerCase();

    if (
      normalized.includes('newsletter') ||
      normalized.includes('beehiiv') ||
      normalized.includes('ghost')
    ) {
      return 'newsletter';
    }

    if (normalized.includes('thread')) {
      return 'thread';
    }

    if (normalized.includes('tweet') || normalized.includes('x post')) {
      return 'tweet';
    }

    if (normalized.includes('article') || normalized.includes('blog')) {
      return 'article';
    }

    if (normalized.includes('post')) {
      return 'post';
    }

    return 'generic';
  }

  private async resolveTurnSkills(
    request: AgentChatRequest,
    context: AgentChatContext,
    policy: ResolvedAgentExecutionPolicy,
    strategySkillSlugs: string[] | undefined,
  ): Promise<{
    resolvedSkills: ResolvedRuntimeSkill[];
    skillPromptSuffix: string;
  }> {
    const modality = this.inferSkillModality(request);
    const resolutionRecord: { id?: string } = {};
    const resolvedSkills =
      this.skillRuntimeService && policy.brandId
        ? await this.skillRuntimeService.resolveActiveSkills(
            context.organizationId,
            policy.brandId,
            strategySkillSlugs,
            {
              actorUserId: context.userId,
              agentType: request.agentType,
              channel: policy.platform,
              modality,
              requestedSkillSlugs: request.requestedSkillSlugs,
              resolutionRecord,
            },
          )
        : [];

    const receipts: SkillSectionReceipt[] = [];
    const skillPromptSuffix = this.skillRuntimeService
      ? this.skillRuntimeService.buildSkillPromptSections(resolvedSkills, [], {
          modality,
          receipts,
        })
      : '';
    await this.skillRuntimeService?.recordSectionReceipts({
      actorUserId: context.userId,
      brandId: policy.brandId,
      organizationId: context.organizationId,
      receipts,
      resolutionId: resolutionRecord.id,
    });

    return { resolvedSkills, skillPromptSuffix };
  }

  private inferSkillModality(request: AgentChatRequest): string | undefined {
    if (request.agentType === AgentType.IMAGE_CREATOR) {
      return 'image';
    }

    if (
      request.agentType === AgentType.VIDEO_CREATOR ||
      request.agentType === AgentType.AI_AVATAR
    ) {
      return 'video';
    }

    const contentFormat = request.pageContext?.contentFormat?.toLowerCase();
    if (contentFormat?.includes('image')) {
      return 'image';
    }
    if (contentFormat?.includes('video')) {
      return 'video';
    }

    const hasImageAttachment = request.attachments?.some(
      (attachment) => attachment.kind === 'image',
    );
    if (hasImageAttachment) {
      return 'image';
    }

    return 'text';
  }

  /**
   * Inject campaign context (brief + recent peer messages) into the system prompt.
   * Called when a strategy is part of a campaign for coordination.
   */
  async injectCampaignContext(
    campaignId: string,
    organizationId: string,
    existingPrompt: string | undefined,
  ): Promise<string | undefined> {
    try {
      const campaign = await this.agentCampaignsService?.findOneById(
        campaignId,
        organizationId,
      );

      if (!campaign) {
        return existingPrompt;
      }

      const recentMessages =
        await this.agentMessageBusService?.getRecentMessages(campaignId, 10);

      const campaignSection = [
        '\n\n## Campaign Coordination',
        `You are part of campaign: "${campaign.label}"`,
        campaign.brief ? `Campaign Brief: ${campaign.brief}` : '',
        `Campaign Status: ${campaign.status}`,
        `Credits Used: ${campaign.creditsUsed} / ${campaign.creditsAllocated} allocated`,
        campaign.agents.length > 1
          ? `Other agents in this campaign: ${campaign.agents.length - 1}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      let peerMessagesSection = '';
      if (recentMessages && recentMessages.length > 0) {
        const messageLines = recentMessages.map(
          (msg) =>
            `- [${msg.type}] Agent ${msg.agentId}: ${JSON.stringify(msg.payload)}`,
        );
        peerMessagesSection = `\n\n## Recent Peer Activity\n${messageLines.join('\n')}`;
      }

      const basePrompt = existingPrompt || '';
      return `${basePrompt}${campaignSection}${peerMessagesSection}`;
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} failed to inject campaign context`,
        error,
      );
      return existingPrompt;
    }
  }
}
