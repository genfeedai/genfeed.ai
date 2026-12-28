import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { resolveGenerationBrandIdForCaller } from '@api/collections/api-keys/utils/resolve-generation-brand-for-caller.util';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { buildPromptBrandingFromBrand } from '@api/collections/brands/utils/brand-context.util';
import { MembersService } from '@api/collections/members/services/members.service';
import { DEFAULT_POST_ENHANCEMENT_PROMPT } from '@api/collections/posts/constants/post-enhancement-default-prompt.constant';
import { EnhancePostDto } from '@api/collections/posts/dto/enhance-post.dto';
import { ExpandToThreadDto } from '@api/collections/posts/dto/expand-thread.dto';
import { GenerateAccountPostDto } from '@api/collections/posts/dto/generate-account-post.dto';
import { GenerateHooksDto } from '@api/collections/posts/dto/generate-hooks.dto';
import type { RecoverPostDto } from '@api/collections/posts/dto/recover-post.dto';
import { type PostDocument } from '@api/collections/posts/post.schema';
import { PostAccountGenerationService } from '@api/collections/posts/services/post-account-generation.service';
import {
  type PostDraftGenerationOptions,
  PostDraftGenerationService,
} from '@api/collections/posts/services/post-draft-generation.service';
import { extractPostGenerationLabel } from '@api/collections/posts/services/post-generation-text.util';
import { PostThreadGenerationService } from '@api/collections/posts/services/post-thread-generation.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import type { TextDispatch } from '@api/collections/posts/services/text-dispatch.types';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import { TEXT_GENERATION_LIMITS } from '@api/constants/text-generation-limits.constant';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { TextDispatchKeyResolver } from '@api/services/byok/text-dispatch-byok.util';
import { isOpenRouterTextModel } from '@api/services/integrations/openrouter/openrouter-model.util';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import {
  ModelCategory,
  PostFormat,
  PromptTemplateKey,
  SystemPromptKey,
} from '@genfeedai/contracts';
import { measurePlatformText } from '@genfeedai/contracts/api-types/contracts/platform-text-length.contract';
import type {
  PostDraftGenerationInput,
  PostDraftGenerationResult,
} from '@genfeedai/contracts/interfaces';
import {
  describePlatformTextLimit,
  getPlatformTextLimit,
} from '@genfeedai/helpers/content/platform-text-length.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';

const JSON_ARRAY_PATTERN = /\[[\s\S]*\]/;
const LIST_NUMBER_PREFIX_PATTERN = /^\d+[.)]\s*/;
const EDGE_QUOTES_PATTERN = /^["']|["']$/g;

/**
 * Identity fields threaded through the generation pipeline. Derived from
 * {@link AuthenticatedUser} so callers can pass the resolved request metadata
 * directly without constructing a bespoke shape.
 */
type GenerationMetadata = Pick<
  AuthenticatedUser,
  'brandId' | 'organizationId' | 'userId' | 'isApiKey' | 'scopes'
>;

/**
 * Stable facade for post AI generation: receipt-backed account and thread
 * runs, delegated thread expansion, enhancement, hook variations, and shared text
 * helpers. Extracted from
 * `PostsOperationsController` so the controller stays a thin HTTP boundary
 * (issue #691), mirroring the existing posts analytics service split.
 */
@Traced()
@Injectable()
export class PostGenerationService {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly brandsService: BrandsService,
    private readonly membersService: MembersService,
    private readonly postAccountGenerationService: PostAccountGenerationService,
    private readonly postDraftGenerationService: PostDraftGenerationService,
    private readonly postThreadGenerationService: PostThreadGenerationService,
    private readonly postsService: PostsService,
    private readonly promptBuilderService: PromptBuilderService,
    private readonly replicateService: ReplicateService,
    private readonly templatesService: TemplatesService,
    private readonly textTaskModel: TextTaskModelService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Extract a label from tweet text (first ~50 characters, truncated at word boundary)
   */
  extractLabelFromTweet(tweetText: string, maxLength: number = 50): string {
    return extractPostGenerationLabel(tweetText, maxLength);
  }

  quoteRecovery(postId: string, identity: GenerationMetadata) {
    return this.postAccountGenerationService.quoteRecovery(postId, identity);
  }

  recoverDraft(
    postId: string,
    quote: RecoverPostDto,
    identity: GenerationMetadata,
  ) {
    return this.postAccountGenerationService.recoverDraft(
      postId,
      quote,
      identity,
    );
  }

  /** Starts an account or thread run through the branded seam; the placeholders return at once. */
  async startAccountContentGeneration(
    dto: GenerateAccountPostDto,
    identity: GenerationMetadata,
  ): Promise<PostDocument[]> {
    return this.postAccountGenerationService.start(dto, identity);
  }

  /** Retries one failed placeholder under a new request key. */
  async retryAccountContentGeneration(
    postId: string,
    requestKey: string,
    identity: GenerationMetadata,
  ): Promise<PostDocument> {
    return this.postAccountGenerationService.retry(
      postId,
      requestKey,
      identity,
    );
  }

  /** Expand a post into a Twitter/X thread, updating child posts as generation completes. */
  async expandThreadAsync(
    originalPost: PostDocument,
    childPosts: PostDocument[],
    dto: ExpandToThreadDto,
    identity: GenerationMetadata,
    dispatch: TextDispatch,
  ): Promise<void> {
    return this.postThreadGenerationService.expandThread(
      originalPost,
      childPosts,
      dto,
      identity,
      dispatch,
    );
  }

  /** Proposes thread replies for review; nothing is saved. */
  async draftThread(
    originalPost: PostDocument,
    dto: ExpandToThreadDto,
    identity: GenerationMetadata,
    dispatch: TextDispatch,
  ): Promise<{ notice?: string; posts: string[] }> {
    return this.postThreadGenerationService.draftThread(
      originalPost,
      dto,
      identity,
      dispatch,
    );
  }

  /** Drafts a channel post from a topic; the caller persists the result. */
  async generateDraftText(
    dto: PostDraftGenerationInput,
    identity: GenerationMetadata,
    resolveApiKey?: TextDispatchKeyResolver,
    options?: PostDraftGenerationOptions,
  ): Promise<PostDraftGenerationResult> {
    return this.postDraftGenerationService.generateDraftText(
      dto,
      identity,
      resolveApiKey,
      options,
    );
  }

  /**
   * Rewrites the post description. A draft (`dto.isDraft`) is returned for
   * review without saving; otherwise the rewrite is saved on the post.
   */
  async enhancePost(
    post: PostDocument,
    dto: EnhancePostDto,
    identity: Pick<AuthenticatedUser, 'organizationId'>,
    dispatch: TextDispatch,
  ): Promise<PostDocument> {
    const description = await this.enhanceDescription(
      post,
      dto,
      identity,
      dispatch,
    );
    if (dto.isDraft) {
      return { ...post, description };
    }
    return this.postsService.patch(String(post.id), { description });
  }

  async enhanceDescription(
    post: Pick<PostDocument, 'description' | 'platform'> &
      Partial<Pick<PostDocument, 'format' | 'parentId'>>,
    dto: EnhancePostDto,
    identity: Pick<AuthenticatedUser, 'organizationId'>,
    dispatch: TextDispatch,
  ): Promise<string> {
    const currentDescription = post.description || '';
    const platform = post.platform || 'social media';

    const platformSystemPromptMap: Record<string, string> = {
      instagram: SystemPromptKey.INSTAGRAM,
      linkedin: SystemPromptKey.LINKEDIN,
      tiktok: SystemPromptKey.TIKTOK,
      twitter: SystemPromptKey.TWITTER,
      youtube: SystemPromptKey.YOUTUBE,
    };

    const systemPromptKey =
      platformSystemPromptMap[platform.toLowerCase()] ||
      SystemPromptKey.DEFAULT;

    const promptVariables = {
      currentDescription,
      platform,
      tone: dto.tone || 'professional',
      userRequest: dto.prompt,
    };
    let prompt: string;
    try {
      prompt = await this.templatesService.getRenderedPrompt(
        PromptTemplateKey.POST_ENHANCEMENT,
        promptVariables,
        identity.organizationId,
      );
    } catch (error: unknown) {
      if (!(error instanceof NotFoundException)) {
        throw error;
      }
      this.logger.warn(
        `Prompt template ${PromptTemplateKey.POST_ENHANCEMENT} is missing; using the built-in rewrite prompt`,
      );
      prompt = this.templatesService.renderPrompt(
        DEFAULT_POST_ENHANCEMENT_PROMPT,
        promptVariables,
      );
    }

    // A short rewrite needs no reasoning. A reasoning default model would
    // otherwise spend the token budget thinking and cut the post off mid-sentence.
    const complete = async (promptText: string): Promise<string> => {
      // Use PromptBuilderService to build prompt with templates and brand context
      const { input } = await this.promptBuilderService.buildPrompt(
        dispatch.modelKey,
        {
          // A long post is rewritten whole, so the budget follows its length.
          maxTokens: Math.max(
            TEXT_GENERATION_LIMITS.postEnhancement,
            currentDescription.length,
          ),
          modelCategory: ModelCategory.TEXT,
          prompt: promptText,
          systemPromptTemplate: systemPromptKey,
          temperature: 0.8,
          useTemplate: false,
        },
        identity.organizationId,
      );
      const completion = await this.replicateService.generateTextCompletionSync(
        dispatch.modelKey,
        isOpenRouterTextModel(dispatch.modelKey)
          ? { ...input, reasoning: { enabled: false } }
          : input,
        dispatch.byokApiKey,
      );
      return (completion ?? '').trim();
    };

    const isThreadPost =
      Boolean(post.parentId) || post.format === PostFormat.THREAD;
    const limit = getPlatformTextLimit(platform, isThreadPost);
    const limitRule = describePlatformTextLimit(
      platform,
      isThreadPost ? limit : undefined,
    );
    const firstPrompt = limitRule
      ? `${prompt}\n\nLength: ${limitRule}. The rewrite must be a complete post that fits, not a cut-off one.`
      : prompt;

    let rewrite = await complete(firstPrompt);
    if (!rewrite) {
      this.logger.warn(
        `Post rewrite returned no text for platform ${platform} (model ${dispatch.modelKey})`,
      );
      throw new ServiceUnavailableException(
        'The AI returned no text for this rewrite. Try again.',
      );
    }

    if (limit !== undefined) {
      const length = measurePlatformText(rewrite, platform);
      if (length > limit) {
        // One corrective pass that names the measured overrun, then refuse:
        // a post over the limit cannot be published as written.
        rewrite = await complete(
          `${firstPrompt}\n\nYour previous attempt counted ${length}, over the limit of ${limit}. Rewrite it shorter, keeping it a complete post, and return only the post text.`,
        );
        if (!rewrite || measurePlatformText(rewrite, platform) > limit) {
          throw new UnprocessableEntityException(
            `The rewrite does not fit the ${limit}-character limit for ${platform}. Shorten the instruction or the draft and try again.`,
          );
        }
      }
    }

    return rewrite;
  }

  /** Generate hook variations for a topic/platform. Throws on AI failure; caller maps the error onto the HTTP boundary. */
  async generateHookVariations(
    dto: GenerateHooksDto,
    identity: Pick<
      AuthenticatedUser,
      'apiKeyId' | 'brandId' | 'id' | 'isApiKey' | 'organizationId' | 'userId'
    >,
    byokApiKeyOverride?: string,
  ): Promise<{
    hooks: string[];
    metadata: {
      count: number;
      generatedAt: string;
      platform: string;
      topic: string;
    };
  }> {
    // #5219/#5292: generation always has an explicit brand, resolved through
    // the single API-key/MCP/session resolver: explicit dto.brandId, else
    // (API-key caller) the key's validated defaultBrandId, else
    // (every other caller) identity.brandId — re-validated, since it can be
    // briefly stale — else the acting member's currentBrandId. Never an
    // org-wide guess.
    const resolvedBrandId = await resolveGenerationBrandIdForCaller({
      explicitBrandId: dto.brandId,
      noApiKeyDefaultBrandMessage:
        'brandId is required to generate hook variations. Configure a default brand for this API key, or pass brandId explicitly.',
      noBrandMessage: 'brandId is required to generate hook variations.',
      services: {
        apiKeysService: this.apiKeysService,
        brandsService: this.brandsService,
        membersService: this.membersService,
      },
      user: identity,
    });
    const brand = await this.brandsService.findOne({
      id: resolvedBrandId,
      organizationId: identity.organizationId,
    });
    if (!brand) {
      throw new BadRequestException(
        'brandId is required to generate hook variations.',
      );
    }

    const count = dto.count || 5;

    const platformToneMap: Record<string, string> = {
      instagram: 'visual, emotional, curiosity-driven. Story-worthy.',
      linkedin:
        'professional, thought-provoking, insightful. Business-oriented.',
      tiktok: 'trendy, bold, pattern-interrupt style. Scroll-stopping.',
      twitter: 'punchy, concise, attention-grabbing. Max 280 chars per hook.',
    };

    const platformGuidance =
      platformToneMap[dto.platform] || platformToneMap.twitter;
    const toneInstruction = dto.tone ? `Tone: ${dto.tone}.` : '';

    const userPrompt = `Generate ${count} different hook variations for this topic: "${dto.topic}"

Platform: ${dto.platform} (${platformGuidance})
${toneInstruction}

Requirements:
- Each hook must be unique in approach (question, statistic, bold claim, story, contrarian take)
- Optimized for ${dto.platform} engagement patterns
- No hashtags in hooks
- Return as JSON array: ["hook1", "hook2", ...]`;

    // Route through the prompt builder so hooks inherit the resolved brand's
    // voice/identity (#5219) and a typed Replicate input, matching the other
    // generation flows (issue #861). Replaces the prior raw-string call that
    // needed a type suppression because generateTextCompletionSync expects
    // an input object.
    const modelKey = await this.textTaskModel.resolve('copywriting', {
      brandId: resolvedBrandId,
      organizationId: identity.organizationId,
      platform: dto.platform,
      userId: identity.userId ?? identity.id,
    });
    const brandPromptBranding = buildPromptBrandingFromBrand(brand);
    const { input } = await this.promptBuilderService.buildPrompt(
      modelKey,
      {
        brand: {
          description: brand.description ?? undefined,
          label: brand.label ?? 'Brand',
          primaryColor: brand.primaryColor ?? undefined,
          secondaryColor: brand.secondaryColor ?? undefined,
          text: brand.text ?? undefined,
        },
        branding: brandPromptBranding,
        brandingMode: 'brand',
        isBrandingEnabled: true,
        maxTokens: TEXT_GENERATION_LIMITS.hookGeneration,
        modelCategory: ModelCategory.TEXT,
        prompt: userPrompt,
        systemPromptTemplate: SystemPromptKey.HOOK_GENERATOR,
        temperature: 0.8,
        useTemplate: false,
      },
      identity.organizationId,
    );

    const result = await this.replicateService.generateTextCompletionSync(
      modelKey,
      input,
      byokApiKeyOverride,
    );

    let hooks: string[] = [];
    try {
      // Try to parse JSON from the response
      const jsonMatch = result.match(JSON_ARRAY_PATTERN);
      if (jsonMatch) {
        hooks = JSON.parse(jsonMatch[0]);
      }
    } catch {
      // Fallback: split by newlines and clean up
      hooks = result
        .split('\n')
        .map((line: string) =>
          line
            .replace(LIST_NUMBER_PREFIX_PATTERN, '')
            .replace(EDGE_QUOTES_PATTERN, '')
            .trim(),
        )
        .filter((line: string) => line.length > 10)
        .slice(0, count);
    }

    const returnedHooks = hooks.slice(0, count);

    return {
      hooks: returnedHooks,
      metadata: {
        count: returnedHooks.length,
        generatedAt: new Date().toISOString(),
        platform: dto.platform,
        topic: dto.topic,
      },
    };
  }
}
