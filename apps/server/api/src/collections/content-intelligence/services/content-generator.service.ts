import { GenerateContentDto } from '@api/collections/content-intelligence/dto/generate-content.dto';
import { type ContentPatternDocument } from '@api/collections/content-intelligence/schemas/content-pattern.schema';
import { PatternStoreService } from '@api/collections/content-intelligence/services/pattern-store.service';
import { PlaybookBuilderService } from '@api/collections/content-intelligence/services/playbook-builder.service';
import { TopPerformerPromptContextService } from '@api/collections/content-intelligence/services/top-performer-prompt-context.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import {
  type SystemWorkflowGraphDefinition,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { toWorkflowInputDocument } from '@api/collections/workflows/utils/workflow-input-document.util';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { TEXT_GENERATION_LIMITS } from '@api/constants/text-generation-limits.constant';
import { SecurityUtil } from '@api/helpers/utils/security/security.util';
import { AgentContextAssemblyService } from '@api/services/agent-context-assembly/agent-context-assembly.service';
import {
  BRAND_CONTEXT_CHARACTER_BUDGET,
  fitBrandContextToBudget,
} from '@api/services/agent-context-assembly/brand-context-budget.util';
import { briefFallbackNotice } from '@api/services/harness/harness-brief.util';
import { collectKnowledgeReceipts } from '@api/services/harness/harness-context-sources.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { createGenfeedActionNode } from '@genfeedai/actions';
import {
  ContentIntelligencePlatform,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import {
  CONTENT_INTELLIGENCE_POST_SCHEMA_NAME,
  CONTENT_INTELLIGENCE_VARIATIONS_SCHEMA_NAME,
  contentIntelligencePostSchema,
  contentIntelligenceVariationsSchema,
} from '@genfeedai/contracts/api-types/contracts';
import { OPEN_POST_LENGTH } from '@genfeedai/contracts/api-types/contracts/channel-caption.contract';
import type { KnowledgeReceipt } from '@genfeedai/contracts/interfaces';
import { describePlatformTextLimit } from '@genfeedai/helpers/content/platform-text-length.helper';
import { extractHashtags } from '@genfeedai/utils/server';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { ZodType } from 'zod';

const CONTENT_INTELLIGENCE_GENERATION_ACTION_ID =
  'content-intelligence.generate';
const LINKEDIN_CONTENT_GENERATION_TOOL_ID = 'generate_content';
const LINKEDIN_PATTERN_GENERATION_ACTION_ID =
  'content-intelligence.generate-linkedin-pattern';
const CONTENT_INTELLIGENCE_WORKFLOW_ID = 'content-intelligence.generation';
const LINKEDIN_CONTENT_WORKFLOW_ID = 'linkedin-content.generation';
const CONTENT_GENERATION_ACTION_IDS = {
  FINALIZE: 'content-intelligence.finalize',
  FREEFORM: 'content-intelligence.generate-freeform',
  LOAD_CONTEXT: 'content-intelligence.load-context',
  LOAD_PATTERNS: 'content-intelligence.load-patterns',
  PLAN: 'content-intelligence.plan',
  TRACK_PATTERN: 'content-intelligence.track-pattern',
} as const;
const CONTENT_INTELLIGENCE_CHILD_WORKFLOW_ID =
  'content-intelligence.generation.one';
const LINKEDIN_CONTENT_CHILD_WORKFLOW_ID = 'linkedin-content.generation.one';

function contentGenerationDefinition(
  canonicalId: string,
  childWorkflowId: string,
  label: string,
): SystemWorkflowGraphDefinition {
  return {
    canonicalId,
    organizationModule: 'playground',
    definition: {
      edges: [
        {
          id: 'context-plan',
          source: 'load-context',
          target: 'plan-generation',
          targetHandle: 'context',
        },
        {
          id: 'patterns-plan',
          source: 'load-patterns',
          target: 'plan-generation',
          targetHandle: 'patterns',
        },
        {
          id: 'plan-condition',
          source: 'plan-generation',
          target: 'has-patterns',
          targetHandle: 'value',
        },
        {
          id: 'plan-items',
          source: 'plan-generation',
          sourceHandle: 'items',
          target: 'generate-patterns',
          targetHandle: 'items',
        },
        {
          id: 'condition-patterns',
          source: 'has-patterns',
          sourceHandle: 'true',
          target: 'generate-patterns',
          targetHandle: 'condition',
        },
        {
          // Freeform generation reads the loaded context, not the plan.
          id: 'context-freeform',
          source: 'load-context',
          target: 'generate-freeform',
          targetHandle: 'state',
        },
        {
          id: 'condition-freeform',
          source: 'has-patterns',
          sourceHandle: 'false',
          target: 'generate-freeform',
          targetHandle: 'condition',
        },
        {
          id: 'patterns-finalize',
          source: 'generate-patterns',
          target: 'finalize-generation',
          targetHandle: 'patternResults',
        },
        {
          id: 'freeform-finalize',
          source: 'generate-freeform',
          target: 'finalize-generation',
          targetHandle: 'freeformResults',
        },
      ],
      inputVariables: [
        { key: 'dto', label: 'Content request', required: true, type: 'json' },
        {
          defaultValue: false,
          key: 'requireBrandHarness',
          label: 'Require saved brand context',
          required: false,
          type: 'json',
        },
      ],
      nodes: [
        createGenfeedActionNode({
          actionId: CONTENT_GENERATION_ACTION_IDS.LOAD_CONTEXT,
          id: 'load-context',
          inputVariableKeys: ['dto', 'requireBrandHarness'],
        }),
        createGenfeedActionNode({
          actionId: CONTENT_GENERATION_ACTION_IDS.LOAD_PATTERNS,
          id: 'load-patterns',
          inputVariableKeys: ['dto'],
        }),
        createGenfeedActionNode({
          actionId: CONTENT_GENERATION_ACTION_IDS.PLAN,
          id: 'plan-generation',
          inputVariableKeys: ['dto'],
        }),
        {
          data: {
            config: {
              customField: 'hasPatterns',
              field: 'custom',
              operator: 'isTrue',
            },
            label: 'Patterns available?',
          },
          id: 'has-patterns',
          position: { x: 0, y: 0 },
          type: 'condition',
        },
        createGenfeedActionNode({
          actionId: 'workflow.for-each',
          id: 'generate-patterns',
          parameters: {
            childWorkflowId,
            itemInputKey: 'item',
            maxConcurrency: 3,
            mode: 'await',
          },
        }),
        createGenfeedActionNode({
          actionId: CONTENT_GENERATION_ACTION_IDS.FREEFORM,
          id: 'generate-freeform',
          inputVariableKeys: ['dto'],
        }),
        createGenfeedActionNode({
          actionId: CONTENT_GENERATION_ACTION_IDS.FINALIZE,
          id: 'finalize-generation',
          inputVariableKeys: ['dto'],
        }),
      ],
    },
    description: label,
    label,
    resultNodeId: 'finalize-generation',
    retention: SystemWorkflowRetention.KEPT,
    version: 1,
  };
}

function contentGenerationChildDefinition(
  canonicalId: string,
  actionId: string,
  label: string,
): SystemWorkflowGraphDefinition {
  return {
    canonicalId,
    organizationModule: 'playground',
    definition: {
      edges: [
        {
          id: 'generate-track',
          source: 'generate-pattern',
          target: 'track-pattern',
          targetHandle: 'state',
        },
      ],
      inputVariables: [
        {
          key: 'item',
          label: 'Pattern generation',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        createGenfeedActionNode({
          actionId,
          id: 'generate-pattern',
          inputVariableKeys: ['item'],
        }),
        createGenfeedActionNode({
          actionId: CONTENT_GENERATION_ACTION_IDS.TRACK_PATTERN,
          id: 'track-pattern',
        }),
      ],
    },
    description: label,
    label,
    resultNodeId: 'track-pattern',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 1,
  };
}

export interface GeneratedContent {
  content: string;
  patternUsed: string;
  patternId?: string;
  hook?: string;
  body?: string;
  cta?: string;
  hashtags: string[];
  /** Set when no model wrote this: the pattern was filled in with the topic. */
  isTemplate?: boolean;
  /** Source versions whose passages reached the brief for this output. */
  knowledgeReceipts?: KnowledgeReceipt[];
  /** Set when this was written from the default packs, not the brand's rules. */
  notice?: string;
}

type PlaybookInsightsView = {
  contentMix?: Record<string, number>;
  postingSchedule?: {
    bestTimes?: string[];
  };
  hashtagStrategy?: {
    optimalCount?: number;
  };
};

/** A content request, with the model picked for this run when there is one. */
type ContentGenerationRequest = GenerateContentDto & { model?: string };

type ContentGenerationContext = {
  dto: ContentGenerationRequest;
  knowledgeReceipts?: KnowledgeReceipt[];
  notice?: string;
  organizationId: string;
  playbookInsights?: PlaybookInsightsView;
  systemPrompt?: string;
};

type ContentGenerationItem = ContentGenerationContext & {
  pattern: ContentPatternDocument;
  trackUsage: boolean;
};

type GeneratedPatternState = ContentGenerationItem & {
  generated: GeneratedContent;
};

/** Receipts describe the brief, so every variation of one run shares them. */
function withKnowledgeReceipts(
  generated: GeneratedContent,
  context: Pick<ContentGenerationContext, 'knowledgeReceipts' | 'notice'>,
): GeneratedContent {
  return {
    ...generated,
    ...(context.knowledgeReceipts?.length
      ? { knowledgeReceipts: context.knowledgeReceipts }
      : {}),
    ...(context.notice ? { notice: context.notice } : {}),
  };
}

const BRAND_CONTEXT_UNAVAILABLE =
  'Brand context is unavailable for this draft. Please retry.';

@Traced()
@Injectable()
export class ContentGeneratorService implements OnModuleInit {
  private readonly constructorName = this.constructor.name;

  constructor(
    private readonly contextAssemblyService: AgentContextAssemblyService,
    private readonly logger: LoggerService,
    private readonly llmDispatcherService: LlmDispatcherService,
    private readonly patternStoreService: PatternStoreService,
    private readonly playbookBuilderService: PlaybookBuilderService,
    private readonly textTaskModel: TextTaskModelService,
    @Optional()
    private readonly topPerformerPromptContextService?: TopPerformerPromptContextService,
    @Optional() private readonly personasService?: PersonasService,
    @Optional()
    private readonly harnessGenerationService?: HarnessGenerationService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    const runner = this.requireWorkflowRunner();
    runner.registerAction(
      CONTENT_GENERATION_ACTION_IDS.LOAD_CONTEXT,
      ({ context, input }) =>
        this.loadGenerationContext(
          context.organizationId,
          context.userId,
          this.readGenerationDto(input.dto),
          input.requireBrandHarness === true,
        ),
    );
    runner.registerAction(
      CONTENT_GENERATION_ACTION_IDS.LOAD_PATTERNS,
      ({ context, input }) =>
        this.selectPatterns(
          context.organizationId,
          this.readGenerationDto(input.dto),
        ),
    );
    runner.registerAction(CONTENT_GENERATION_ACTION_IDS.PLAN, ({ input }) =>
      this.planGeneration(
        input.context as ContentGenerationContext,
        input.patterns as ContentPatternDocument[],
      ),
    );
    runner.registerAction(
      CONTENT_INTELLIGENCE_GENERATION_ACTION_ID,
      ({ input }) =>
        this.generatePatternItem(input.item as ContentGenerationItem),
    );
    runner.registerAction(CONTENT_GENERATION_ACTION_IDS.FREEFORM, ({ input }) =>
      this.generateFreeformState(input.state as ContentGenerationContext),
    );
    runner.registerAction(
      CONTENT_GENERATION_ACTION_IDS.TRACK_PATTERN,
      ({ input }) =>
        this.trackPatternUsage(input.state as GeneratedPatternState),
    );
    runner.registerAction(CONTENT_GENERATION_ACTION_IDS.FINALIZE, ({ input }) =>
      this.finalizeGeneration(input),
    );
    runner.registerWorkflow(
      contentGenerationDefinition(
        CONTENT_INTELLIGENCE_WORKFLOW_ID,
        CONTENT_INTELLIGENCE_CHILD_WORKFLOW_ID,
        'Content Intelligence Generation',
      ),
    );
    runner.registerWorkflow(
      contentGenerationChildDefinition(
        CONTENT_INTELLIGENCE_CHILD_WORKFLOW_ID,
        CONTENT_INTELLIGENCE_GENERATION_ACTION_ID,
        'Generate One Content Pattern',
      ),
    );
    runner.registerWorkflow(
      contentGenerationDefinition(
        LINKEDIN_CONTENT_WORKFLOW_ID,
        LINKEDIN_CONTENT_CHILD_WORKFLOW_ID,
        'LinkedIn Content Generation',
      ),
    );
    runner.registerWorkflow(
      contentGenerationChildDefinition(
        LINKEDIN_CONTENT_CHILD_WORKFLOW_ID,
        LINKEDIN_PATTERN_GENERATION_ACTION_ID,
        'Generate One LinkedIn Content Pattern',
      ),
    );
    runner.registerAction(LINKEDIN_PATTERN_GENERATION_ACTION_ID, ({ input }) =>
      this.generatePatternItem({
        ...(input.item as ContentGenerationItem),
        dto: {
          ...(input.item as ContentGenerationItem).dto,
          platform: ContentIntelligencePlatform.LINKEDIN,
        },
      }),
    );
  }

  async getSocialGenerationContext(
    organizationId: string,
    dto: ContentGenerationRequest,
  ): Promise<string[]> {
    const [patterns, performance] = await Promise.all([
      this.patternStoreService.findByOrganization(organizationId, {
        platform: dto.platform,
        limit: 3,
      }),
      this.buildTopPerformerSystemPrompt(organizationId, dto),
    ]);
    const observations = patterns.flatMap((pattern) => {
      const formula = pattern.extractedFormula ?? pattern.description;
      return formula
        ? [
            `Historical content pattern: ${SecurityUtil.sanitizePromptInput(formula, 1000)}`,
          ]
        : [];
    });
    if (performance) observations.push(performance);
    return observations;
  }

  async generateContentWorkflow(
    userId: string | undefined,
    organizationId: string,
    dto: ContentGenerationRequest,
    requireBrandHarness = false,
  ): Promise<GeneratedContent[]> {
    const actionId =
      dto.platform === ContentIntelligencePlatform.LINKEDIN
        ? LINKEDIN_CONTENT_GENERATION_TOOL_ID
        : CONTENT_INTELLIGENCE_GENERATION_ACTION_ID;
    const workflowId =
      dto.platform === ContentIntelligencePlatform.LINKEDIN
        ? LINKEDIN_CONTENT_WORKFLOW_ID
        : CONTENT_INTELLIGENCE_WORKFLOW_ID;
    const { result } = await this.requireWorkflowRunner().runWorkflow<
      GeneratedContent[]
    >({
      actionType: actionId,
      canonicalId: workflowId,
      inputValues: { dto: toWorkflowInputDocument(dto), requireBrandHarness },
      metadata: { brandId: dto.brandId, origin: 'api' },
      organizationId,
      source: 'ContentGeneratorService.generateContentWorkflow',
      trigger: WorkflowExecutionTrigger.API,
      userId,
    });
    return result;
  }

  generateContent(
    organizationId: string,
    dto: ContentGenerationRequest,
  ): Promise<GeneratedContent[]> {
    return this.generateContentWorkflow(undefined, organizationId, dto);
  }

  private async loadGenerationContext(
    organizationId: string,
    userId: string,
    dto: ContentGenerationRequest,
    requireBrandHarness = false,
  ): Promise<ContentGenerationContext> {
    const brandContext = requireBrandHarness
      ? null
      : await this.contextAssemblyService.assembleContext({
          brandId: dto.brandId?.toString?.(),
          layers: {
            brandGuidance: true,
            brandIdentity: true,
            brandMemory: true,
            performancePatterns: true,
            ragContext: true,
            recentPosts: true,
          },
          organizationId: organizationId.toString(),
          platform: dto.platform,
          query: dto.topic,
          userId,
        });

    const brandContributions = brandContext
      ? this.contextAssemblyService.buildBrandContextContributions(brandContext)
      : [];
    const harness = await this.buildHarnessSystemPrompt(
      organizationId,
      userId,
      dto,
      requireBrandHarness,
    );
    const harnessSystemPrompt = harness.prompt;
    const topPerformerSystemPrompt = requireBrandHarness
      ? undefined
      : await this.buildTopPerformerSystemPrompt(organizationId, dto);
    const systemPrompt = requireBrandHarness
      ? harnessSystemPrompt
      : fitBrandContextToBudget(
          [
            ...brandContributions,
            topPerformerSystemPrompt,
            harnessSystemPrompt,
          ],
          BRAND_CONTEXT_CHARACTER_BUDGET,
        ) || undefined;
    let playbookInsights: PlaybookInsightsView | undefined;
    if (dto.playbookId) {
      const playbook = await this.playbookBuilderService.findOne({
        id: dto.playbookId,
        organizationId: organizationId,
      });
      if (playbook) {
        playbookInsights = playbook.insights as unknown as PlaybookInsightsView;
      }
    }
    return {
      dto,
      ...(harness.knowledgeReceipts.length > 0
        ? { knowledgeReceipts: harness.knowledgeReceipts }
        : {}),
      ...(harness.notice ? { notice: harness.notice } : {}),
      organizationId,
      playbookInsights,
      systemPrompt,
    };
  }

  private planGeneration(
    context: ContentGenerationContext,
    patterns: ContentPatternDocument[],
  ): {
    hasPatterns: boolean;
    items: ContentGenerationItem[];
  } {
    const count = context.dto.variationsCount ?? 3;
    if (patterns.length === 0) {
      return { hasPatterns: false, items: [] };
    }
    const directCount = Math.min(patterns.length, count);
    const items: ContentGenerationItem[] = [];
    for (let index = 0; index < count; index++) {
      const pattern =
        index < directCount
          ? patterns[index]
          : patterns[Math.floor(Math.random() * patterns.length)];
      items.push({ ...context, pattern, trackUsage: index < directCount });
    }
    return { hasPatterns: true, items };
  }

  private async generatePatternItem(
    item: ContentGenerationItem,
  ): Promise<GeneratedPatternState> {
    const generated = await this.generateFromPattern(
      item.dto,
      item.pattern,
      item.organizationId,
      item.playbookInsights,
      item.systemPrompt,
    );
    return { ...item, generated: withKnowledgeReceipts(generated, item) };
  }

  private async trackPatternUsage(
    state: GeneratedPatternState,
  ): Promise<GeneratedContent> {
    if (state.trackUsage && state.pattern.id) {
      await this.patternStoreService.incrementUsage(
        state.pattern.id,
        state.organizationId,
      );
    }
    return state.generated;
  }

  private async generateFreeformState(
    state: ContentGenerationContext,
  ): Promise<GeneratedContent[]> {
    const results = await this.generateWithoutPatterns(
      state.dto,
      state.dto.variationsCount ?? 3,
      state.organizationId,
      state.systemPrompt,
    );
    return results.map((generated) => withKnowledgeReceipts(generated, state));
  }

  private finalizeGeneration(
    input: Record<string, unknown>,
  ): GeneratedContent[] {
    if (Array.isArray(input.freeformResults)) {
      return input.freeformResults as GeneratedContent[];
    }
    const patternResults = input.patternResults as
      | { results?: Array<{ result?: GeneratedContent }> }
      | undefined;
    return (patternResults?.results ?? []).flatMap(({ result }) =>
      result ? [result] : [],
    );
  }

  private async selectPatterns(
    organizationId: string,
    dto: ContentGenerationRequest,
  ): Promise<ContentPatternDocument[]> {
    // If specific pattern is requested
    if (dto.patternId) {
      const pattern = await this.patternStoreService.findOne({
        id: dto.patternId,
        organizationId: organizationId,
      });
      return pattern ? [pattern] : [];
    }

    // Filter patterns by criteria
    return this.patternStoreService.findByOrganization(organizationId, {
      patternType: dto.patternType,
      platform: dto.platform,
      templateCategory: dto.templateCategory,
    });
  }

  private async buildHarnessSystemPrompt(
    organizationId: string,
    userId: string,
    dto: ContentGenerationRequest,
    requireBrandHarness = false,
  ): Promise<{
    knowledgeReceipts: KnowledgeReceipt[];
    notice?: string;
    prompt?: string;
  }> {
    // No brand, or no harness wired in (tests only): there are no rules to read.
    if (!dto.brandId || !this.harnessGenerationService) {
      if (requireBrandHarness) throw new Error(BRAND_CONTEXT_UNAVAILABLE);
      return { knowledgeReceipts: [] };
    }
    // A failed lookup fails the draft: a brand's copy is never written with no
    // rules at all.
    const persona = this.personasService
      ? await this.personasService.findOne({
          brandId: dto.brandId,
          organizationId: organizationId,
        })
      : null;

    // Single seam: HarnessGenerationService.resolveTextBrief (over
    // resolveBrief) is the only place that folds pgvector brand content memory
    // into the brief (#3020). `includeContentMemory` is left unset so its own
    // gate (`includeContentMemory ?? Boolean(topic?.trim())`) decides. A brand
    // whose rules cannot be read gets the default packs.
    const brief = await this.harnessGenerationService.resolveTextBrief({
      userId,
      additionalSources:
        dto.additionalContext?.map((content, index) => ({
          content,
          id: `content-context-${index}`,
          kind: 'audience_signal',
        })) ?? [],
      brandId: dto.brandId,
      contentType: 'post',
      ...(dto.knowledge ? { knowledgeSelection: dto.knowledge } : {}),
      objective: 'engagement',
      organizationId,
      persona,
      platform: dto.platform,
      topic: dto.topic,
    });

    const formattedBrief = this.harnessGenerationService.formatBrief(brief);
    if (
      !brief ||
      !formattedBrief?.trim() ||
      (requireBrandHarness &&
        formattedBrief.length > BRAND_CONTEXT_CHARACTER_BUDGET)
    ) {
      throw new Error(BRAND_CONTEXT_UNAVAILABLE);
    }
    const notice = briefFallbackNotice(brief);
    return {
      knowledgeReceipts: collectKnowledgeReceipts(brief.sources),
      ...(notice ? { notice } : {}),
      prompt: formattedBrief,
    };
  }

  private async buildTopPerformerSystemPrompt(
    organizationId: string,
    dto: ContentGenerationRequest,
  ): Promise<string | undefined> {
    if (!this.topPerformerPromptContextService || !dto.brandId) {
      return undefined;
    }

    try {
      return await this.topPerformerPromptContextService.assembleContext({
        brandId: dto.brandId,
        organizationId: organizationId.toString(),
        platform: dto.platform,
        query: dto.topic,
      });
    } catch (error: unknown) {
      this.logger.warn(
        `${this.constructorName}: Top performer context assembly failed`,
        error,
      );
      return undefined;
    }
  }

  private async generateFromPattern(
    dto: ContentGenerationRequest,
    pattern: ContentPatternDocument,
    organizationId: string,
    playbookInsights?: PlaybookInsightsView,
    systemPrompt?: string,
  ): Promise<GeneratedContent> {
    const prompt = this.buildGenerationPrompt(dto, pattern, playbookInsights);

    try {
      const parsed = await this.callStructuredLLM(
        dto,
        prompt,
        contentIntelligencePostSchema,
        CONTENT_INTELLIGENCE_POST_SCHEMA_NAME,
        organizationId,
        systemPrompt,
      );

      return {
        ...(parsed.body != null ? { body: parsed.body } : {}),
        content: parsed.content,
        ...(parsed.cta != null ? { cta: parsed.cta } : {}),
        hashtags: dto.hashtags ?? extractHashtags(parsed.content),
        ...(parsed.hook != null ? { hook: parsed.hook } : {}),
        ...(pattern.id ? { patternId: pattern.id.toString() } : {}),
        patternUsed: pattern.extractedFormula ?? 'pattern',
      };
    } catch (error: unknown) {
      this.logger.error(`${this.constructorName}: Generation failed`, error);

      // Fallback: simple template fill
      return this.fillPatternTemplate(dto, pattern);
    }
  }

  private async generateWithoutPatterns(
    dto: ContentGenerationRequest,
    count: number,
    organizationId: string,
    systemPrompt?: string,
  ): Promise<GeneratedContent[]> {
    const results: GeneratedContent[] = [];
    const prompt = this.buildFreeformPrompt(dto, count);

    try {
      const parsed = await this.callStructuredLLM(
        dto,
        prompt,
        contentIntelligenceVariationsSchema,
        CONTENT_INTELLIGENCE_VARIATIONS_SCHEMA_NAME,
        organizationId,
        systemPrompt,
      );

      for (const variation of parsed.variations.slice(0, count)) {
        results.push({
          content: variation.content,
          hashtags: dto.hashtags ?? extractHashtags(variation.content),
          patternUsed: 'freeform',
        });
      }
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName}: Freeform generation failed`,
        error,
      );
    }

    return results;
  }

  private buildGenerationPrompt(
    dto: ContentGenerationRequest,
    pattern: ContentPatternDocument,
    playbookInsights?: PlaybookInsightsView,
  ): string {
    // Sanitize user-provided inputs to prevent prompt injection
    const safeTopic = SecurityUtil.sanitizePromptInput(dto.topic, 500);
    const safeFormula = SecurityUtil.sanitizePromptInput(
      pattern.extractedFormula ?? '',
      1000,
    );
    const safeExample = SecurityUtil.sanitizePromptInput(
      pattern.rawExample?.slice(0, 500) ?? '',
      500,
    );
    const placeholders = pattern.placeholders ?? [];

    let prompt = `Generate a ${dto.platform} post about: "${safeTopic}"

Use this proven pattern:
FORMULA: ${safeFormula}
EXAMPLE: ${safeExample}

PLACEHOLDERS TO FILL: ${placeholders.join(', ')}

LENGTH: ${this.getPlatformLength(dto.platform)}. Open with a strong hook in the first line.`;

    if (playbookInsights) {
      prompt += `

BEST PRACTICES FROM TOP PERFORMERS:
- Content mix suggests focusing on: ${Object.entries(
        playbookInsights.contentMix || {},
      )
        .filter(([, v]) => (v as number) > 0.1)
        .map(([k]) => k)
        .join(', ')}
- Best posting times: ${(playbookInsights.postingSchedule?.bestTimes || []).join(', ')}
- Optimal hashtag count: ${playbookInsights.hashtagStrategy?.optimalCount || 5}`;
    }

    if (dto.additionalContext && dto.additionalContext.length > 0) {
      const safeContext = SecurityUtil.sanitizePromptInputArray(
        dto.additionalContext,
        500,
      );
      prompt += `

ADDITIONAL CONTEXT:
${safeContext.join('\n')}`;
    }

    prompt += `

Return the complete post, plus its opening hook, main body and call to action
where the post has them.`;

    return prompt;
  }

  private buildFreeformPrompt(
    dto: ContentGenerationRequest,
    count: number,
  ): string {
    // Sanitize user-provided inputs to prevent prompt injection
    const safeTopic = SecurityUtil.sanitizePromptInput(dto.topic, 500);
    // 500 matches the pattern-path cap so batch diversity captions survive as
    // individual additionalContext lines.
    const safeContext = dto.additionalContext
      ? SecurityUtil.sanitizePromptInputArray(dto.additionalContext, 500)
      : [];

    return `Generate ${count} ${dto.platform} post variations about: "${safeTopic}"

Requirements:
1. Each post should have an engaging hook
2. Platform-appropriate length (${this.getPlatformLength(dto.platform)})
3. Include a subtle call to action
4. Natural, conversational tone
5. When generating multiple posts, each must use a different angle, opener, and structure — not a light rewrite of the same line

${safeContext.length > 0 ? `Context:\n${safeContext.join('\n')}` : ''}

Return one variation per post.`;
  }

  private getPlatformLength(platform: string): string {
    switch (platform) {
      case 'twitter':
        return describePlatformTextLimit(platform) ?? OPEN_POST_LENGTH;
      case 'threads':
        return describePlatformTextLimit(platform) ?? '500 characters max';
      case 'linkedin':
        return '1500-3000 characters';
      case 'instagram':
        return '300-500 characters';
      case 'tiktok':
        return '150-300 characters';
      default:
        return '500-1000 characters';
    }
  }

  private async callStructuredLLM<TResult>(
    dto: ContentGenerationRequest,
    prompt: string,
    schema: ZodType<TResult>,
    schemaName: string,
    organizationId: string,
    systemPrompt?: string,
  ): Promise<TResult> {
    return this.llmDispatcherService.completeStructured(
      {
        max_tokens: TEXT_GENERATION_LIMITS.contentGeneration,
        messages: [
          ...(systemPrompt
            ? [{ content: systemPrompt, role: 'system' as const }]
            : []),
          { content: prompt, role: 'user' as const },
        ],
        model: await this.textTaskModel.resolve('copywriting', {
          brandId: dto.brandId,
          explicit: dto.model,
          organizationId,
          platform: dto.platform,
        }),
        schema,
        schemaName,
        temperature: 0.8,
      },
      organizationId,
    );
  }

  private fillPatternTemplate(
    dto: ContentGenerationRequest,
    pattern: ContentPatternDocument,
  ): GeneratedContent {
    let content = pattern.extractedFormula ?? dto.topic;
    const placeholders = pattern.placeholders ?? [];

    // Simple placeholder replacement
    for (const placeholder of placeholders) {
      content = content.replace(
        new RegExp(`\\[${placeholder}\\]`, 'gi'),
        dto.topic,
      );
    }

    return {
      content,
      hashtags: dto.hashtags ?? [],
      isTemplate: true,
      ...(pattern.id ? { patternId: pattern.id.toString() } : {}),
      patternUsed: pattern.extractedFormula ?? 'pattern',
    };
  }

  private readGenerationDto(
    value: unknown,
    defaultPlatform?: ContentIntelligencePlatform,
  ): ContentGenerationRequest {
    const input =
      value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    if (typeof input.topic !== 'string' || input.topic.trim().length === 0) {
      throw new Error('Missing required content generation input: topic');
    }
    const platform =
      Object.values(ContentIntelligencePlatform).find(
        (candidate) => candidate === input.platform,
      ) ?? defaultPlatform;
    if (!platform) {
      throw new Error('Missing required content generation input: platform');
    }
    if (
      typeof input.brandId !== 'string' ||
      input.brandId.trim().length === 0
    ) {
      // #5219: generation always has an explicit brand — no server-side guessing.
      throw new Error('Missing required content generation input: brandId');
    }
    return {
      ...input,
      platform,
      topic: input.topic.trim(),
    } as ContentGenerationRequest;
  }

  private requireWorkflowRunner(): SystemWorkflowRunnerService {
    if (!this.moduleRef) {
      throw new Error('Workflow action runner is unavailable');
    }
    return this.moduleRef.get(SystemWorkflowRunnerService, { strict: false });
  }
}
