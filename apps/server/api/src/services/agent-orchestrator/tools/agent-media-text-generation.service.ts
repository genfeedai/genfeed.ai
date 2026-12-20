import { randomUUID } from 'node:crypto';
import type { BrandAccessActor } from '@api/authorization/brand-access/brand-access.service';
import type {
  ResolveGenerationBrandMembersServiceLike,
  ResolveGenerationBrandServiceLike,
} from '@api/collections/brands/utils/resolve-generation-brand.util';
import { resolveGenerationBrand } from '@api/collections/brands/utils/resolve-generation-brand.util';
import { ContentGeneratorService } from '@api/collections/content-intelligence/services/content-generator.service';
import { KnowledgeSelectionService } from '@api/collections/contexts/services/knowledge-selection.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  type NewsletterDraftRequest,
  NewslettersService,
} from '@api/collections/newsletters/services/newsletters.service';
import {
  type AiActionResult,
  AiActionsService,
} from '@api/endpoints/ai-actions/ai-actions.service';
import { BrandedContentActionsService } from '@api/endpoints/ai-actions/branded-content-actions.service';
import { BrandedTextActionsService } from '@api/endpoints/ai-actions/branded-text-actions.service';
import type {
  BrandedPostsOutcomeV1,
  TextActionFailureV1,
} from '@api/endpoints/ai-actions/branded-text-actions.types';
import {
  AiActionType,
  type ExecuteAiActionDto,
} from '@api/endpoints/ai-actions/dto/ai-action.dto';
import { parseReplyVariantsParams } from '@api/endpoints/ai-actions/reply-variants-params.util';
import { parseTextActionParams } from '@api/endpoints/ai-actions/text-action-params.util';
import {
  AGENT_GENERATION_GATEWAY,
  type IAgentGenerationGateway,
} from '@api/services/agent-orchestrator/gateway/agent-generation-gateway.interface';
import { handoffDraftToApprovals } from '@api/services/agent-orchestrator/tools/agent-draft-approvals-handoff.util';
import {
  isPlainMediaResponseRecord,
  readArticleResource,
  toMediaResponseRecord,
} from '@api/services/agent-orchestrator/tools/agent-media-generation-response-readers';
import { interactiveUserId } from '@api/services/agent-orchestrator/tools/agent-media-model.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import { resolveToolSchedulePrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import {
  type TextGenerationReceipt,
  TextGenerationReceiptService,
} from '@api/services/harness/text-generation-receipt.service';
import { ConversationModelChoiceService } from '@api/services/router/conversation-model-choice.service';
import { ScriptGenerationService } from '@api/services/script-generation/script-generation.service';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import {
  ActivitySource,
  ContentIntelligencePlatform,
  formatPlatformLabel,
  KnowledgeSourcePurpose,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  ARTIFACT_EDITOR_ROUTES,
  GENERATE_CONTENT_TEXT_CREDITS,
} from '@genfeedai/contracts/constants';
import type {
  AgentToolResult,
  KnowledgeSelection,
} from '@genfeedai/contracts/interfaces';
import type { ContentKind } from '@genfeedai/harness';
import { extractHashtags } from '@genfeedai/utils/server';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable, Optional } from '@nestjs/common';

const AI_ACTIONS: Readonly<Record<string, AiActionType>> = {
  'adapt-platform': AiActionType.ADAPT_PLATFORM,
  'add-hashtags': AiActionType.ADD_HASHTAGS,
  'analytics-insight': AiActionType.ANALYTICS_INSIGHT,
  'content-suggest': AiActionType.CONTENT_SUGGEST,
  enhance: AiActionType.ENHANCE_PROMPT,
  'enhance-prompt': AiActionType.ENHANCE_PROMPT,
  expand: AiActionType.EXPAND,
  'explain-metric': AiActionType.EXPLAIN_METRIC,
  'grammar-check': AiActionType.GRAMMAR_CHECK,
  hashtags: AiActionType.ADD_HASHTAGS,
  'hook-generator': AiActionType.HOOK_GENERATOR,
  rewrite: AiActionType.REWRITE,
  'seo-optimize': AiActionType.SEO_OPTIMIZE,
  shorten: AiActionType.SHORTEN,
  'suggest-keywords': AiActionType.SUGGEST_KEYWORDS,
  'tone-adjust': AiActionType.TONE_ADJUST,
  translate: AiActionType.TRANSLATE,
};

/**
 * The user's composer selection is authoritative for the turn: the model may
 * not swap it for sources or purposes of its own choosing. Without one, tool
 * parameters may name sources or purposes. Ids never widen scope: retrieval
 * still filters by the caller's organization and brand.
 */
export function resolveToolKnowledgeSelection(
  params: Record<string, unknown>,
  ctx: Pick<ToolExecutionContext, 'knowledgeSelection'>,
): KnowledgeSelection | undefined {
  if (hasKnowledgeSelection(ctx.knowledgeSelection)) {
    return ctx.knowledgeSelection;
  }
  const sourceIds = readStringList(params.knowledgeSourceIds);
  const purposes = readStringList(params.knowledgePurposes)?.filter(
    (purpose): purpose is KnowledgeSourcePurpose =>
      Object.values(KnowledgeSourcePurpose).includes(
        purpose as KnowledgeSourcePurpose,
      ),
  );
  if (sourceIds?.length || purposes?.length) {
    return {
      ...(sourceIds?.length ? { sourceIds } : {}),
      ...(purposes?.length ? { purposes } : {}),
    };
  }
  return ctx.knowledgeSelection;
}

function hasKnowledgeSelection(
  selection: KnowledgeSelection | undefined,
): selection is KnowledgeSelection {
  return Boolean(
    selection?.sourceIds?.length ||
      selection?.spaceIds?.length ||
      selection?.purposes?.length,
  );
}

function readStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter(
    (item): item is string => typeof item === 'string' && item.trim() !== '',
  );
  return items.length > 0 ? items : undefined;
}

/** Mirrors `MaxLength(500)` on `GenerateArticlesDto.prompt`. */
const ARTICLE_PROMPT_MAX_LENGTH = 500;
const MAX_VARIATIONS = 5;

/**
 * The tool speaks `topic` plus `targetAudience` and `length`; the article DTO
 * has only a free-text `prompt`. Fold the framing into it, as `create_article`
 * did, rather than inventing DTO fields.
 */
function buildArticlePrompt(params: Record<string, unknown>): string {
  const topic =
    readOptionalString(params.topic) ?? readOptionalString(params.prompt) ?? '';
  const audience = readOptionalString(params.targetAudience);
  const length = readOptionalString(params.length);
  const framing = [
    audience ? `Write it for this audience: ${audience}.` : undefined,
    length ? `Length: ${length}.` : undefined,
  ]
    .filter(Boolean)
    .join(' ');
  return (framing ? `${topic}\n\n${framing}` : topic).slice(
    0,
    ARTICLE_PROMPT_MAX_LENGTH,
  );
}

function readVariationsCount(
  value: unknown,
): { ok: true; count: number } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, count: 1 };
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_VARIATIONS
    ? { ok: true, count: value }
    : { ok: false };
}

/** Flat charge for one social or newsletter draft (catalog `generate_content`). */
const TEXT_GENERATION_CREDITS = GENERATE_CONTENT_TEXT_CREDITS;

const EMPTY_TEXT_GENERATION_RESULT: AgentToolResult = {
  creditsUsed: 0,
  error: 'Content generation returned no draft. No credits were charged.',
  success: false,
};

const INSUFFICIENT_TEXT_CREDITS_RESULT: AgentToolResult = {
  creditsUsed: 0,
  /** Stable reason for clients that must tell a credit limit from any other failure. */
  data: { code: 'insufficient_credits' },
  error: 'Not enough credits to generate content.',
  success: false,
};

/**
 * A stopped branded generation: the stable code, the seam reason and the
 * receipt it left. `isCharged` is true when the known provider cost was
 * charged because the provider was already reached.
 */
function stoppedTextResult(
  outcome: TextActionFailureV1,
  isCharged: boolean,
): AgentToolResult {
  return {
    creditsUsed: isCharged ? TEXT_GENERATION_CREDITS : 0,
    ...(isCharged ? { isBillingDelegated: true } : {}),
    data: {
      code: outcome.code,
      ...(outcome.reasonCode ? { reasonCode: outcome.reasonCode } : {}),
      ...(outcome.receiptId ? { receiptId: outcome.receiptId } : {}),
    },
    error: outcome.message,
    success: false,
  };
}

function readTextList(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : undefined;
}

@Traced()
@Injectable()
export class AgentMediaTextGenerationService {
  constructor(
    private readonly aiActionsService: AiActionsService,
    private readonly brandedContentActions: BrandedContentActionsService,
    private readonly newslettersService: NewslettersService,
    @Inject(AGENT_GENERATION_GATEWAY)
    private readonly generationGateway: IAgentGenerationGateway,
    @Inject('AGENT_BRANDS_SERVICE')
    private readonly brandsService: ResolveGenerationBrandServiceLike,
    @Inject('AGENT_MEMBERS_SERVICE')
    private readonly membersService: ResolveGenerationBrandMembersServiceLike,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly brandedTextActions: BrandedTextActionsService,
    private readonly contentGenerator: ContentGeneratorService,
    private readonly knowledgeSelection: KnowledgeSelectionService,
    private readonly scriptGeneration: ScriptGenerationService,
    private readonly textReceipt: TextGenerationReceiptService,
    private readonly textTaskModel: TextTaskModelService,
    private readonly conversationModelChoice: ConversationModelChoiceService,
    @Optional() private readonly turboRunService?: TurboRunService,
    @Optional() private readonly logger?: LoggerService,
  ) {}

  /** The model picked in this conversation for posts and other short copy. */
  private pickedPostModel(
    ctx: ToolExecutionContext,
  ): Promise<string | undefined> {
    return this.conversationModelChoice.find('post', ctx);
  }

  /**
   * The model for long-form writing: the one picked for this run, else the one
   * picked in the conversation, else the member's own writing default.
   */
  private async pickedModel(
    ctx: ToolExecutionContext,
  ): Promise<string | undefined> {
    return (
      ctx.generationModelOverride ??
      (await this.conversationModelChoice.find('article', ctx)) ??
      (await this.textTaskModel.personalDefault('copywriting', {
        organizationId: ctx.organizationId,
        userId: interactiveUserId(ctx),
      }))
    );
  }

  /** The receipt every text result carries; it never fails the generation. */
  private buildReceipt(
    ctx: ToolExecutionContext,
    request: {
      brandId: string;
      contentType: ContentKind;
      model: string | null;
      platform?: string;
    },
  ): Promise<TextGenerationReceipt> {
    return this.textReceipt.build({
      ...request,
      apiKeyId: ctx.apiKeyContext?.apiKeyId,
      isApiKey: ctx.apiKeyContext?.isApiKey,
      organizationId: ctx.organizationId,
      scopes: ctx.apiKeyContext?.scopes,
      userId: ctx.userId,
    });
  }

  /**
   * Explicit brandId, then the thread brand, then the member's current brand
   * (#5219). Headless MCP calls carry no thread brand, so they rely on the
   * first and last steps.
   */
  private async resolveBrandId(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<string | undefined> {
    const brand = await resolveGenerationBrand({
      brandsService: this.brandsService,
      contextBrandId: ctx.brandId,
      explicitBrandId:
        typeof params.brandId === 'string' ? params.brandId : undefined,
      membersService: this.membersService,
      organizationId: ctx.organizationId,
      userId: ctx.userId,
    });
    return brand?.id ? String(brand.id) : undefined;
  }

  /**
   * Text generation has no billing endpoint behind it, so the handler admits
   * and settles its own flat charge and marks the result billing-delegated.
   * That charges MCP calls (which skip the agent turn's settlement) and keeps
   * in-app turns from charging twice.
   */
  private async hasTextGenerationCredits(
    ctx: ToolExecutionContext,
  ): Promise<boolean> {
    return this.creditsUtilsService.checkOrganizationCreditsAvailable(
      ctx.organizationId,
      TEXT_GENERATION_CREDITS,
    );
  }

  private async chargeTextGeneration(
    ctx: ToolExecutionContext,
    brandId: string,
    description: string,
  ): Promise<void> {
    await this.creditsUtilsService.deductCreditsFromOrganization(
      ctx.organizationId,
      ctx.userId,
      TEXT_GENERATION_CREDITS,
      description,
      ActivitySource.SCRIPT,
      { brandId },
    );
  }

  /** A stopped run that already reached the provider is charged, not released. */
  private async chargeStoppedText(
    ctx: ToolExecutionContext,
    brandId: string,
    description: string,
    outcome: TextActionFailureV1,
  ): Promise<AgentToolResult> {
    const isCharged = outcome.hasNewDispatch === true;
    if (isCharged) {
      await this.chargeTextGeneration(ctx, brandId, description);
    }
    return stoppedTextResult(outcome, isCharged);
  }

  async aiAction(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const requestedAction = String(params.action || '')
      .trim()
      .toLowerCase();
    const action = AI_ACTIONS[requestedAction] ?? AiActionType.ENHANCE_PROMPT;
    const language = readOptionalString(params.language);
    if (action === AiActionType.TRANSLATE && !language) {
      return {
        creditsUsed: 0,
        error: 'language is required to translate text.',
        success: false,
      };
    }
    const dto: ExecuteAiActionDto = {
      action,
      content:
        (params.text as string | undefined) ??
        (params.content as string | undefined) ??
        '',
      context: language ? { language } : undefined,
    };
    const result: AiActionResult = await this.aiActionsService.execute(
      ctx.organizationId,
      dto,
      { brandId: ctx.brandId, userId: ctx.userId },
    );

    return {
      creditsUsed: 1,
      data: {
        result: result.result,
        tokensUsed: result.tokensUsed,
        ...(result.notice ? { notice: result.notice } : {}),
        ...(result.receipt ? { receipt: result.receipt } : {}),
      },
      success: true,
    };
  }

  /**
   * Proofreads or rewrites the user's own draft (#4343). Billing mirrors social
   * generation: admitted up front, charged once after a new provider call, never
   * for a replay of the same `requestKey` or a failed edit.
   */
  async refineText(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const parsed = parseTextActionParams(params);
    if (!parsed.ok) {
      return { creditsUsed: 0, error: parsed.error, success: false };
    }
    return this.runBrandedTextAction({
      chargeLabel: `Agent tool: refine_text (${parsed.value.mode})`,
      ctx,
      missingBrandError: 'A brand is required to edit text.',
      params,
      run: async (brandId, actor) =>
        this.brandedTextActions.run({
          actor,
          brandId,
          defaultsUserId: interactiveUserId(ctx),
          pickedModel: await this.pickedPostModel(ctx),
          mode: parsed.value.mode,
          platform: parsed.value.platform,
          requestKey: parsed.value.requestKey,
          text: parsed.value.text,
        }),
    });
  }

  /** Reply options to a post, one flat charge like any social draft (#4342). */
  async generateReplyVariants(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const parsed = parseReplyVariantsParams(params);
    if (!parsed.ok) {
      return { creditsUsed: 0, error: parsed.error, success: false };
    }
    return this.runBrandedTextAction({
      chargeLabel: `Agent tool: generate_reply_variants (${parsed.value.tone})`,
      ctx,
      missingBrandError: 'A brand is required to write replies.',
      params,
      run: async (brandId, actor) =>
        this.brandedTextActions.draftReplyVariants({
          actor,
          brandId,
          defaultsUserId: interactiveUserId(ctx),
          pickedModel: await this.pickedPostModel(ctx),
          platform: parsed.value.platform,
          postAuthor: parsed.value.postAuthor,
          postContent: parsed.value.postContent,
          requestKey: parsed.value.requestKey,
          tone: parsed.value.tone,
          variants: parsed.value.variants,
        }),
    });
  }

  private async runBrandedTextAction(input: {
    chargeLabel: string;
    ctx: ToolExecutionContext;
    missingBrandError: string;
    params: Record<string, unknown>;
    run: (
      brandId: string,
      actor: BrandAccessActor,
    ) => Promise<
      | { hasNewDispatch: boolean; kind: 'completed'; result: object }
      | TextActionFailureV1
    >;
  }): Promise<AgentToolResult> {
    const { ctx } = input;
    const brandId = await this.resolveBrandId(input.params, ctx);
    if (!brandId) {
      return {
        creditsUsed: 0,
        error: input.missingBrandError,
        success: false,
      };
    }
    if (!(await this.hasTextGenerationCredits(ctx))) {
      return INSUFFICIENT_TEXT_CREDITS_RESULT;
    }
    const outcome = await input.run(
      brandId,
      resolveToolSchedulePrincipal(ctx) ?? {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
      },
    );
    if (outcome.kind === 'failed') {
      return this.chargeStoppedText(ctx, brandId, input.chargeLabel, outcome);
    }
    if (outcome.hasNewDispatch) {
      await this.chargeTextGeneration(ctx, brandId, input.chargeLabel);
    }
    return {
      creditsUsed: outcome.hasNewDispatch ? TEXT_GENERATION_CREDITS : 0,
      data: { ...outcome.result },
      isBillingDelegated: true,
      success: true,
    };
  }

  async generateContent(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const requestedType = String(
      params.type || params.contentType || '',
    ).trim();
    const normalizedType = requestedType.toLowerCase();

    if (normalizedType === 'newsletter') {
      return this.generateNewsletter(params, ctx);
    }
    if (normalizedType === 'script') {
      return this.generateScript(params, ctx);
    }
    if (
      normalizedType === 'article' ||
      normalizedType === 'x-article' ||
      params.longForm === true
    ) {
      return this.generateArticle(params, ctx, normalizedType);
    }
    const variations = readVariationsCount(params.variationsCount);
    if (!variations.ok) {
      return {
        creditsUsed: 0,
        error: `variationsCount must be an integer from 1 to ${MAX_VARIATIONS}`,
        success: false,
      };
    }
    return this.generateSocialContent(
      params,
      ctx,
      normalizedType,
      variations.count,
    );
  }

  /**
   * Scripts are long-form, not platform-limited posts: the server composes the
   * brand harness brief and writes the script against it, then hands the text
   * back for the chat to save as a script work object.
   */
  private async generateScript(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const brandId = await this.resolveBrandId(params, ctx);
    if (!brandId) {
      return {
        creditsUsed: 0,
        error: 'A brand is required to generate a script.',
        success: false,
      };
    }
    const topic =
      readOptionalString(params.topic) ?? readOptionalString(params.prompt);
    if (!topic) {
      return {
        creditsUsed: 0,
        error: 'A topic is required to generate a script.',
        success: false,
      };
    }
    if (!(await this.hasTextGenerationCredits(ctx))) {
      return INSUFFICIENT_TEXT_CREDITS_RESULT;
    }
    const durationSeconds = Number(params.durationSeconds);
    const { content, model, notice } = await this.scriptGeneration.generate({
      brandId,
      durationSeconds:
        Number.isFinite(durationSeconds) && durationSeconds > 0
          ? Math.round(durationSeconds)
          : undefined,
      instructions: readOptionalString(params.instructions),
      model: await this.pickedModel(ctx),
      organizationId: ctx.organizationId,
      platform: readOptionalString(params.platform),
      topic,
      userId: ctx.userId,
    });
    if (!content) {
      return EMPTY_TEXT_GENERATION_RESULT;
    }
    await this.chargeTextGeneration(
      ctx,
      brandId,
      'Agent tool: generate_content (script)',
    );
    return {
      creditsUsed: TEXT_GENERATION_CREDITS,
      data: {
        content,
        ...(notice ? { notice } : {}),
        receipt: await this.buildReceipt(ctx, {
          brandId,
          contentType: 'script',
          model,
          platform: readOptionalString(params.platform),
        }),
        type: 'script',
      },
      isBillingDelegated: true,
      success: true,
    };
  }

  private async generateNewsletter(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const brandId = await this.resolveBrandId(params, ctx);
    if (!brandId) {
      return {
        creditsUsed: 0,
        error: 'A brand is required to generate content.',
        success: false,
      };
    }
    if (!(await this.hasTextGenerationCredits(ctx))) {
      return INSUFFICIENT_TEXT_CREDITS_RESULT;
    }
    const dto: NewsletterDraftRequest = {
      angle: readOptionalString(params.angle),
      instructions: readOptionalString(params.instructions),
      model: await this.pickedModel(ctx),
      topic:
        readOptionalString(params.topic) ??
        readOptionalString(params.prompt) ??
        '',
    };
    const newsletter = await this.newslettersService.generateDraft(dto, {
      brandId,
      organizationId: ctx.organizationId,
      userId: ctx.userId,
    });
    const newsletterId = readOptionalString(newsletter.id);
    const content = readOptionalString(newsletter.content) ?? '';
    if (!content.trim()) {
      return EMPTY_TEXT_GENERATION_RESULT;
    }
    await this.chargeTextGeneration(
      ctx,
      brandId,
      'Agent tool: generate_content (newsletter)',
    );
    const subject =
      readOptionalString(newsletter.label) ??
      readOptionalString(newsletter.topic) ??
      'Newsletter draft';
    const preheader = readOptionalString(newsletter.summary);

    return {
      creditsUsed: TEXT_GENERATION_CREDITS,
      data: {
        content,
        newsletterId,
        ...(newsletter.notice ? { notice: newsletter.notice } : {}),
        preheader,
        receipt: await this.buildReceipt(ctx, {
          brandId,
          contentType: 'newsletter',
          model: null,
        }),
        subject,
      },
      isBillingDelegated: true,
      nextActions: newsletterId
        ? [
            {
              contentFormat: 'newsletter',
              ctas: [
                {
                  href: `${APP_ROUTES.PUBLISHING.POSTS}/${newsletterId}`,
                  label: 'Open newsletter',
                },
              ],
              description: 'Newsletter draft ready for review.',
              id: `newsletter-gen-${newsletterId}`,
              platform: 'newsletter',
              preheader,
              subject,
              textContent: content,
              title: subject,
              type: 'content_preview_card',
            },
          ]
        : [],
      success: true,
    };
  }

  private async generateArticle(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
    normalizedType: string,
  ): Promise<AgentToolResult> {
    const articleType =
      normalizedType === 'x-article' ? 'x-article' : 'standard';
    const brandId = await this.resolveBrandId(params, ctx);
    if (!brandId) {
      return {
        creditsUsed: 0,
        error: 'A brand is required to generate an article.',
        success: false,
      };
    }
    const picked = await this.pickedModel(ctx);
    const model = await this.textTaskModel.resolve('copywriting', {
      brandId,
      explicit: picked,
      organizationId: ctx.organizationId,
    });
    const response = toMediaResponseRecord(
      await this.generationGateway.generateArticle({
        body: {
          count: articleType === 'standard' ? 1 : undefined,
          generateHeaderImage:
            articleType === 'x-article'
              ? Boolean(params.generateHeaderImage ?? true)
              : undefined,
          keywords: Array.isArray(params.keywords)
            ? (params.keywords as string[])
            : undefined,
          ...(picked ? { model: picked } : {}),
          prompt: buildArticlePrompt(params),
          targetWordCount:
            articleType === 'x-article'
              ? (params.targetWordCount as number | undefined)
              : undefined,
          tone: readOptionalString(params.tone),
          type: articleType,
        },
        principal: {
          brandId,
          organizationId: ctx.organizationId,
          userId: ctx.userId,
        },
      }),
    );
    const resource = readArticleResource(response);
    const attributes = isPlainMediaResponseRecord(resource?.attributes)
      ? resource.attributes
      : (resource ?? {});
    const articleId =
      readOptionalString(resource?.id) ?? readOptionalString(attributes.id);
    const articleContent = readOptionalString(attributes.content) ?? '';
    const articleTitle = readOptionalString(attributes.label) ?? '';

    return {
      creditsUsed: 0,
      data: {
        articleId,
        content: articleContent,
        receipt: await this.buildReceipt(ctx, {
          brandId,
          contentType: 'article',
          model,
        }),
        summary: (attributes.summary as string) || '',
        title: articleTitle,
        type: articleType,
      },
      isBillingDelegated: true,
      nextActions: articleId
        ? [
            {
              contentFormat: 'article',
              ctas: [
                {
                  href: `${ARTIFACT_EDITOR_ROUTES.article}/${articleId}`,
                  label: 'Open article',
                },
              ],
              description:
                articleType === 'x-article'
                  ? 'X Article generated with review cycle.'
                  : 'Article generated with review cycle.',
              id: `article-gen-${articleId}`,
              textContent: articleContent,
              title:
                articleTitle ||
                (articleType === 'x-article'
                  ? 'X Article generated'
                  : 'Article generated'),
              type: 'content_preview_card',
            },
          ]
        : [],
      success: true,
    };
  }

  /**
   * Social drafts are written through the branded seam (#5786): the server
   * resolves the mode (approved kit, else the provisional draft), one
   * receipt-backed provider call writes the posts, and the receipt id returns
   * to the chat. Billing mirrors the other text tools: admitted up front,
   * charged once after a new provider call.
   */
  private async generateSocialContent(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
    normalizedType: string,
    variationsCount: number,
  ): Promise<AgentToolResult> {
    const platform =
      readOptionalString(params.platform) ??
      ContentIntelligencePlatform.TWITTER;
    const topic = readOptionalString(params.topic);
    if (!topic) {
      return {
        creditsUsed: 0,
        error: 'A topic is required to generate content.',
        success: false,
      };
    }
    const knowledge = resolveToolKnowledgeSelection(params, ctx);
    const brandId = await this.resolveBrandId(params, ctx);
    if (!brandId) {
      return {
        creditsUsed: 0,
        error: 'A brand is required to generate content.',
        success: false,
      };
    }
    if (!(await this.hasTextGenerationCredits(ctx))) {
      return INSUFFICIENT_TEXT_CREDITS_RESULT;
    }
    const actor = resolveToolSchedulePrincipal(ctx) ?? {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
    };
    const knowledgeSourceIds =
      await this.knowledgeSelection.resolveBrandedSourceIds(
        ctx.organizationId,
        brandId,
        knowledge,
        actor,
      );
    if (knowledge?.purposes?.length && !knowledgeSourceIds?.length)
      return {
        creditsUsed: 0,
        success: false,
        data: { code: 'knowledge_selection_empty' },
        error:
          'No visible knowledge sources match this selection. Choose sources before generating.',
      };
    const intelligencePlatform = Object.values(
      ContentIntelligencePlatform,
    ).find((value) => value === platform);
    const observations = intelligencePlatform
      ? await this.contentGenerator.getSocialGenerationContext(
          ctx.organizationId,
          {
            brandId,
            platform: intelligencePlatform,
            topic,
            variationsCount,
          },
        )
      : [];
    const isThread = normalizedType === 'thread';
    const outcome: BrandedPostsOutcomeV1 =
      await this.brandedContentActions.generateSocial({
        actor,
        additionalContext: [
          ...(readTextList(params.additionalContext) ?? []),
          ...observations,
        ],
        brandId,
        defaultsUserId: interactiveUserId(ctx),
        pickedModel: await this.pickedPostModel(ctx),
        isThread,
        knowledgeSourceIds,
        knowledgeSpaceIds: knowledge?.purposes?.length
          ? []
          : knowledge?.spaceIds,
        platform,
        requestKey: randomUUID(),
        topic,
        variants: variationsCount,
      });
    const chargeLabel = `Agent tool: generate_content (${normalizedType})`;
    if (outcome.kind === 'failed') {
      return this.chargeStoppedText(ctx, brandId, chargeLabel, outcome);
    }
    if (outcome.hasNewDispatch) {
      await this.chargeTextGeneration(ctx, brandId, chargeLabel);
    }
    const { posts, postId, receiptId, receiptState } = outcome.result;
    const content = isThread ? posts.join('\n\n') : posts[0];
    const reviewTurboRunId = await this.handoffGeneratedSocialDraft({
      brandId,
      content,
      ctx,
      isThread,
      platform,
      postId,
      receiptId,
      topic,
    });

    return {
      creditsUsed: outcome.hasNewDispatch ? TEXT_GENERATION_CREDITS : 0,
      isBillingDelegated: true,
      data: {
        content,
        hashtags: extractHashtags(content),
        postId,
        ...(reviewTurboRunId ? { reviewTurboRunId } : {}),
        receipt: await this.buildReceipt(ctx, {
          brandId,
          contentType: isThread ? 'thread' : 'post',
          model: outcome.result.model ?? null,
          platform,
        }),
        receiptId,
        receiptState,
        ...(variationsCount > 1 && !isThread
          ? {
              variations: posts.map((post) => ({
                content: post,
                hashtags: extractHashtags(post),
              })),
            }
          : {}),
      },
      nextActions: [
        {
          brandedReceipt: { id: receiptId, state: receiptState },
          contentFormat: isThread ? 'thread' : 'social_post',
          description: `${formatPlatformLabel(platform)} draft ready for review.`,
          id: `content-gen-${receiptId}`,
          platform,
          textContent: posts[0],
          title: `${formatPlatformLabel(platform)} ${isThread ? 'thread' : 'post'}`,
          tweets: posts,
          type: 'content_preview_card',
        },
      ],
      success: true,
    };
  }

  /**
   * Autopilot cadence calls pass strategyId/sourceActionId and own their own
   * quality gate and Approvals handoff; every other generate_content draft
   * (MCP generate_text, scheduled conversations, agent turns) lands in
   * Publishing > Approvals directly.
   */
  private handoffGeneratedSocialDraft(input: {
    brandId: string;
    content: string;
    ctx: ToolExecutionContext;
    isThread: boolean;
    platform: string;
    postId?: string;
    receiptId: string;
    topic: string;
  }): Promise<string | undefined> {
    if (!input.postId || input.ctx.strategyId || input.ctx.sourceActionId) {
      return Promise.resolve(undefined);
    }
    return handoffDraftToApprovals({
      brandId: input.brandId,
      caption: input.content,
      ctx: input.ctx,
      idempotencyKey: `generate-content-review:${input.receiptId}`,
      label: `${formatPlatformLabel(input.platform)} ${input.isThread ? 'thread' : 'post'}: ${input.topic}`,
      logger: this.logger,
      platform: input.platform,
      postId: input.postId,
      prompt: input.topic,
      turboRunService: this.turboRunService,
    });
  }
}
