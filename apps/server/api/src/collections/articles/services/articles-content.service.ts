import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { unwrapFencedJson } from '@genfeedai/helpers';
/**
 * Articles Content Service
 * Handles AI-powered content generation:
 * - Generate articles from prompts using AI
 * - Convert articles to Twitter threads
 * - Poll generation status
 * - Handle content generation failures
 *
 * This service encapsulates all AI-related content operations
 * to keep the main ArticlesService focused on CRUD operations.
 */

import { TwitterThreadResponse } from '@api/collections/articles/dto/article-to-thread.dto';
import {
  ArticleGenerationType,
  type GenerateArticlesDto,
} from '@api/collections/articles/dto/generate-articles.dto';
import { type ArticleDocument } from '@api/collections/articles/schemas/article.schema';
import { ArticleContentPersistenceService } from '@api/collections/articles/services/article-content-persistence.service';
import { ArticleReviewService } from '@api/collections/articles/services/article-review.service';
import { ArticleTextGenerationService } from '@api/collections/articles/services/article-text-generation.service';
import type {
  ArticleCreateFn,
  ArticleCycleModelConfig,
  ArticleExistingReviewContext,
  ArticleGenerationContext,
  ArticleGenerationDraft,
  ArticleGenerationReviewState,
  ArticleGenerationRevisionState,
  ArticleGenerationWorkItem,
  ArticleHarnessContext,
  ArticleReviewRubric,
  ParsedXArticleDrafts,
  XArticleContentMetadata,
} from '@api/collections/articles/services/articles-content.types';
import { buildTwitterThreadTweets } from '@api/collections/articles/utils/article-thread.util';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { AccountPublishingContextService } from '@api/collections/credentials/services/account-publishing-context.service';
import type { PersonaDocument } from '@api/collections/personas/schemas/persona.schema';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import { scopedWhere } from '@api/index';
import { toActionJsonOutput } from '@api/services/agent-orchestrator/utils/agent-action-output.util';
import type { TextByokDispatch } from '@api/services/byok/text-dispatch-byok.util';
import {
  briefFallbackNotice,
  buildHarnessInput,
  buildPromptBuilderBrandContext,
} from '@api/services/harness/harness-brief.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import {
  ArticleCategory,
  ArticleStatus,
  ModelCategory,
  PromptTemplateKey,
  SystemPromptKey,
} from '@genfeedai/contracts';
import {
  ARTICLE_SECTION_GUIDANCE,
  creatorArticlePath,
  normalizeArticleSlug,
} from '@genfeedai/contracts/constants';
import type { AccountPublishingContext } from '@genfeedai/contracts/interfaces';
import type {
  ArticleGenerationResponse,
  GeneratedArticleData,
} from '@genfeedai/contracts/interfaces/content/article.interface';
import { escapeHtml } from '@genfeedai/helpers/security/escape-html.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

export type {
  ArticleCycleModelConfig,
  ArticleExistingReviewContext,
  ArticleGenerationContext,
  ArticleGenerationReviewState,
  ArticleGenerationRevisionState,
  ArticleGenerationWorkItem,
  ArticleReviewRubric,
} from '@api/collections/articles/services/articles-content.types';

const TRAILING_SLASH_PATTERN = /\/$/;
const WHITESPACE_RUN_PATTERN = /\s+/;

type HarnessPersonaInput = Parameters<typeof buildHarnessInput>[0]['persona'];

/**
 * A model-suggested slug is untrusted text (`test-article-for-genfeed.ai`).
 * Fold it into the public slug shape, falling back to the label, then a
 * generated id, so persisted slugs always satisfy `ARTICLE_SLUG_PATTERN`.
 */
function toGeneratedArticleSlug(
  suggested: string | undefined,
  label: string,
  fallback: string,
): string {
  return (
    normalizeArticleSlug(suggested ?? '') ||
    normalizeArticleSlug(label) ||
    fallback
  );
}

/** The model may write `null` or non-strings; the step contract takes labels only. */
function toDraftTags(tags: unknown): { tags?: string[] } {
  return Array.isArray(tags)
    ? { tags: tags.filter((tag): tag is string => typeof tag === 'string') }
    : {};
}

@Traced()
@Injectable()
export class ArticlesContentService {
  private readonly constructorName = this.constructor.name;
  private readonly defaultArticleLabel = 'Untitled Article';

  constructor(
    private readonly platformSettingsService: PlatformSettingsService,
    private readonly logger: LoggerService,
    private readonly configService: ConfigService,
    private readonly articleTextGenerationService: ArticleTextGenerationService,
    private readonly articleReviewService: ArticleReviewService,
    private readonly articleContentPersistenceService: ArticleContentPersistenceService,

    @Optional() private readonly templatesService?: TemplatesService,
    @Optional() private readonly brandsService?: BrandsService,
    @Optional() private readonly personasService?: PersonasService,
    @Optional()
    private readonly harnessGenerationService?: HarnessGenerationService,
    @Optional()
    private readonly accountPublishingContextService?: AccountPublishingContextService,
    @Optional() private readonly replicateService?: ReplicateService,
  ) {}

  private appendAccountPublishingContextToPrompt(
    prompt: string,
    context?: AccountPublishingContext,
  ): string {
    if (!context) {
      return prompt;
    }

    return [
      prompt,
      '',
      'Account publishing context:',
      ...context.promptHints.map((hint) => `- ${hint}`),
      ...context.constraints.notes.map((note) => `- ${note}`),
      '',
      'Write this as a copy-ready X Article for the selected account. Do not mention that Genfeed cannot publish it.',
    ].join('\n');
  }

  private async resolveArticleAccountPublishingContext(params: {
    brandId: string;
    credentialId?: string;
    organizationId: string;
    type?: ArticleGenerationType;
  }): Promise<AccountPublishingContext | undefined> {
    if (
      params.type !== ArticleGenerationType.X_ARTICLE ||
      !params.credentialId ||
      !this.accountPublishingContextService
    ) {
      return undefined;
    }

    return this.accountPublishingContextService.resolve({
      brandId: params.brandId,
      credentialId: params.credentialId,
      organizationId: params.organizationId,
      surface: 'x-article',
    });
  }

  async prepareGeneration(
    generateDto: GenerateArticlesDto,
    userId: string,
    organizationId: string,
    brandId: string,
    modelConfig: ArticleCycleModelConfig,
  ): Promise<ArticleGenerationContext> {
    this.assertGenerationReady();
    const generationType = generateDto.type || ArticleGenerationType.STANDARD;
    const isXArticle = generationType === ArticleGenerationType.X_ARTICLE;
    const templateKey = isXArticle
      ? PromptTemplateKey.X_ARTICLE_GENERATE
      : PromptTemplateKey.ARTICLE_GENERATE;
    const templateVariables = isXArticle
      ? {
          keywords: generateDto.keywords?.join(', ') || '',
          prompt: generateDto.prompt,
          targetWordCount: generateDto.targetWordCount || 5000,
          tone: generateDto.tone || 'authoritative',
        }
      : {
          category: generateDto.category || '',
          count: generateDto.count || 1,
          keywords: generateDto.keywords?.join(', ') || '',
          prompt: generateDto.prompt,
        };
    const baseSourceLines = [
      ...(generateDto.keywords?.map((keyword) => `keyword: ${keyword}`) ?? []),
      ...(generateDto.tone ? [`tone: ${generateDto.tone}`] : []),
      ...(isXArticle
        ? [`targetWordCount: ${generateDto.targetWordCount || 5000}`]
        : []),
    ];
    let accountPublishingContext: AccountPublishingContext | undefined;
    let prompt: string;
    let harnessContext: ArticleHarnessContext;
    if (isXArticle) {
      [accountPublishingContext, prompt] = await Promise.all([
        this.resolveArticleAccountPublishingContext({
          brandId,
          credentialId: generateDto.credential,
          organizationId,
          type: generationType,
        }),
        this.renderGenerationPrompt(
          templateKey,
          templateVariables,
          organizationId,
        ),
      ]);
      harnessContext = await this.buildArticleHarnessContext({
        brandId,
        contentType: 'article',
        objective: 'authority',
        organizationId,
        sourceLines: [
          ...(accountPublishingContext?.promptHints ?? []),
          ...baseSourceLines,
        ],
        topic: generateDto.prompt,
        userId,
      });
    } else {
      [prompt, harnessContext] = await Promise.all([
        this.renderGenerationPrompt(
          templateKey,
          templateVariables,
          organizationId,
        ),
        this.buildArticleHarnessContext({
          brandId,
          contentType: 'article',
          objective: 'authority',
          organizationId,
          sourceLines: baseSourceLines,
          topic: generateDto.prompt,
          userId,
        }),
      ]);
    }
    return {
      brandId,
      category: isXArticle
        ? ArticleCategory.X_ARTICLE
        : generateDto.category || ArticleCategory.POST,
      generateDto,
      generationType,
      harnessContext,
      maxCount: isXArticle ? 1 : generateDto.count || 1,
      modelConfig,
      organizationId,
      parseFailureLabel: isXArticle
        ? 'Failed to parse X Article generation JSON'
        : 'Failed to parse article generation JSON',
      prompt: this.appendAccountPublishingContextToPrompt(
        `${prompt}\n${ARTICLE_SECTION_GUIDANCE} ${isXArticle ? 'Put the plain text titles in sections[].heading.' : 'Use <h2> elements in the HTML body.'}`,
        accountPublishingContext,
      ),
      systemPromptTemplate: isXArticle
        ? SystemPromptKey.X_ARTICLE
        : SystemPromptKey.ARTICLE,
      textPromptTemplate: isXArticle
        ? PromptTemplateKey.X_ARTICLE_GENERATE
        : PromptTemplateKey.TEXT_ARTICLE,
      userId,
    };
  }

  async generateDrafts(
    context: ArticleGenerationContext,
    byok?: TextByokDispatch,
  ): Promise<{
    billedCredits: number;
    context: ArticleGenerationContext;
    items: ArticleGenerationWorkItem[];
  }> {
    let billedCredits = 0;
    const responseText =
      await this.articleTextGenerationService.runTextGenerationStep({
        basePrompt: context.prompt,
        byok,
        buildPromptOptions: {
          maxTokens: (await this.platformSettingsService.getFeatureSettings())
            .generationMaxTokens,
          modelCategory: ModelCategory.TEXT,
          promptTemplate: context.textPromptTemplate,
          systemPromptTemplate: context.systemPromptTemplate,
          temperature: 0.8,
        },
        failureMessage: 'Failed to generate content from AI service',
        harnessContext: context.harnessContext,
        model: context.modelConfig.generationModel,
        onBilling: (charge) => {
          billedCredits += charge.amount;
        },
        organizationId: context.organizationId,
      });
    const response = this.parseArticleGenerationJson(
      responseText,
      context.parseFailureLabel,
    );
    const drafts =
      context.generationType === ArticleGenerationType.X_ARTICLE
        ? this.parseXArticleDrafts(response).drafts
        : this.normalizeStandardGenerationDrafts(response);
    return {
      billedCredits,
      context,
      items: drafts.slice(0, context.maxCount).map((draft) => ({
        context,
        draft,
      })),
    };
  }

  async reviewDraft(
    item: ArticleGenerationWorkItem,
    byok?: TextByokDispatch,
  ): Promise<ArticleGenerationReviewState> {
    const result = await this.articleReviewService.reviewDraft({
      byok,
      draft: item.draft,
      harnessContext: item.context.harnessContext,
      modelConfig: item.context.modelConfig,
      organizationId: item.context.organizationId,
      type: item.context.generationType,
    });
    return {
      ...item,
      billedCredits: result.charge.amount,
      review: result.review,
    };
  }

  async reviseDraft(
    state: ArticleGenerationReviewState,
    byok?: TextByokDispatch,
  ): Promise<ArticleGenerationRevisionState> {
    const result = await this.articleReviewService.reviseDraft({
      byok,
      draft: state.draft,
      harnessContext: state.context.harnessContext,
      modelConfig: state.context.modelConfig,
      organizationId: state.context.organizationId,
      prompt: state.context.generateDto.prompt,
      review: state.review,
      type: state.context.generationType,
    });
    return {
      ...state,
      billedCredits: state.billedCredits + result.charge.amount,
      updated: result.updated,
    };
  }

  async persistDraft(
    state: ArticleGenerationRevisionState,
    createArticleFn: ArticleCreateFn,
  ): Promise<{ article: ArticleDocument; billedCredits: number }> {
    const article =
      await this.articleContentPersistenceService.persistGeneratedArticle({
        brandId: state.context.brandId,
        category: state.context.category,
        createArticleFn,
        draft: state.updated,
        organizationId: state.context.organizationId,
        slug: state.draft.slug,
        tagLabels: state.draft.tags,
        userId: state.context.userId,
      });
    return { article, billedCredits: state.billedCredits };
  }

  private assertGenerationReady(): void {
    if (!this.replicateService) {
      throw new Error('OpenAI service not available');
    }

    if (!this.configService) {
      throw new Error('Config service not available');
    }
  }

  private async renderGenerationPrompt(
    templateKey: PromptTemplateKey,
    variables: Record<string, unknown>,
    organizationId: string,
  ): Promise<string> {
    const prompt = await this.templatesService?.getRenderedPrompt(
      templateKey,
      variables,
      organizationId,
    );

    if (!prompt) {
      throw new Error('Template service not available');
    }

    await this.templatesService?.updateMetadata(templateKey, {
      incrementUsage: true,
    });

    return prompt;
  }

  private parseArticleGenerationJson(
    responseText: string,
    parseFailureLabel: string,
  ): ArticleGenerationResponse {
    try {
      return JSON.parse(
        unwrapFencedJson(responseText),
      ) as ArticleGenerationResponse;
    } catch (parseError) {
      this.logger.error(parseFailureLabel, {
        parseError,
        responseText: responseText.substring(0, 500),
      });
      throw new Error('Invalid JSON response from AI service');
    }
  }

  private normalizeStandardGenerationDrafts(
    response: ArticleGenerationResponse,
  ): ArticleGenerationDraft[] {
    let generatedArticles: GeneratedArticleData[];
    if (response?.articles && Array.isArray(response.articles)) {
      if (response.articles.length === 0) {
        throw new Error('The model returned no articles');
      }
      generatedArticles = response.articles;
    } else if (response?.slug || response?.title || response?.label) {
      generatedArticles = [response as GeneratedArticleData];
    } else {
      throw new Error('Unexpected response format from AI service');
    }

    return generatedArticles.map((generated, index) => {
      const label =
        generated.label || generated.title || `Generated Article ${index + 1}`;
      return {
        content: generated.content || '',
        label,
        slug: toGeneratedArticleSlug(
          generated.slug,
          label,
          `article-${Date.now()}-${index}`,
        ),
        summary: generated.summary || '',
        ...toDraftTags(generated.tags),
      };
    });
  }

  private parseXArticleDrafts(
    response: ArticleGenerationResponse,
  ): ParsedXArticleDrafts {
    if (
      !response?.title ||
      !response?.sections ||
      !Array.isArray(response.sections)
    ) {
      throw new Error('Unexpected response format from AI service');
    }

    // Sections are folded into `content`. Do not persist `xArticleMetadata` —
    // Article has no such column (#2859).
    const { content, wordCount } = this.buildXArticleContentAndMetadata(
      response.sections,
    );

    return {
      drafts: [
        {
          content,
          label: response.title,
          slug: toGeneratedArticleSlug(
            response.slug,
            response.title,
            `x-article-${Date.now()}`,
          ),
          summary: response.summary || '',
          ...toDraftTags(response.tags),
        },
      ],
      wordCount,
    };
  }

  /**
   * Convert article to Twitter thread
   */
  async convertToTwitterThread(
    article: ArticleDocument,
    resolvePublicHandle: (
      articleId: string,
      organizationId: string,
    ) => Promise<string | null>,
  ): Promise<TwitterThreadResponse> {
    try {
      this.logger.debug(`${this.constructorName} convertToTwitterThread`, {
        articleId: article.id,
      });

      // Resolve the article URL for the trailing link tweet. A tweet is a
      // public broadcast, so an unpublished article gets no link at all —
      // linking one would publish the draft (and any preview grant with it).
      // Only articles with a public handle are hosted on the website at all.
      let articleUrl: string | undefined;
      const publicUrl = (
        this.configService?.get('GENFEEDAI_PUBLIC_URL') as string | undefined
      )?.replace(TRAILING_SLASH_PATTERN, '');
      if (
        article.slug &&
        publicUrl &&
        String(article.status) === ArticleStatus.PUBLISHED
      ) {
        const handle = await resolvePublicHandle(
          String(article.id),
          String(article.organizationId),
        );
        if (handle) {
          articleUrl = `${publicUrl}${creatorArticlePath(handle, article.slug)}`;
        }
      }

      const tweets = buildTwitterThreadTweets({
        articleUrl,
        content: article.content ?? '',
        label: this.getArticleLabel(article),
        summary: article.summary ?? '',
      });

      this.logger.log(
        `${this.constructorName} converted article to ${tweets.length} tweets`,
        { articleId: article.id, totalTweets: tweets.length },
      );

      return { totalTweets: tweets.length, tweets } as TwitterThreadResponse;
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} convertToTwitterThread failed`,
        {
          articleId: article.id,
          error,
        },
      );
      throw error;
    }
  }

  /**
   * Build the concatenated HTML body and reading metadata for an X Article from
   * its generated sections. Extracted from generateLongFormArticle.
   */
  private buildXArticleContentAndMetadata(
    sections: NonNullable<ArticleGenerationResponse['sections']>,
  ): XArticleContentMetadata {
    // Headings and pull quotes are plain-text fields; escape them before
    // wrapping in HTML so generated text can't inject markup. section.content
    // is intentionally HTML and passes through unescaped.
    // Build full HTML content by concatenating sections
    const htmlParts: string[] = [];
    for (const section of sections) {
      if (section.heading) {
        htmlParts.push(`<h2>${escapeHtml(section.heading)}</h2>`);
      }
      if (section.content) {
        htmlParts.push(section.content);
      }
      if (section.pullQuote) {
        htmlParts.push(
          `<blockquote>${escapeHtml(section.pullQuote)}</blockquote>`,
        );
      }
    }
    const content = htmlParts.join('\n');

    // Calculate word count and estimated read time
    const plainText = htmlToText(content);
    const wordCount = plainText
      .split(WHITESPACE_RUN_PATTERN)
      .filter(Boolean).length;
    const estimatedReadTime = Math.ceil(wordCount / 250);

    return {
      content,
      metadata: {
        estimatedReadTime,
        sections: sections.map((section, index) => ({
          content: section.content || '',
          heading: section.heading || '',
          id: `section-${index + 1}`,
          order: index + 1,
          pullQuote: section.pullQuote,
        })),
        wordCount,
      },
      wordCount,
    };
  }

  /**
   * The article's brief comes from the shared resolver, like every other text
   * path: the approved Brand OS revision, the harness profile and the brand
   * memory. When the brand's own rules cannot be read the default packs write
   * the article and `notice` says so.
   */
  private async buildArticleHarnessContext(params: {
    brandId?: string;
    contentType: 'article';
    objective: 'authority';
    organizationId: string;
    sourceLines?: string[];
    topic: string;
    userId: string;
  }): Promise<ArticleHarnessContext> {
    if (
      !params.brandId ||
      !this.brandsService ||
      !this.harnessGenerationService ||
      !this.personasService
    ) {
      return { promptBuilder: {} };
    }

    const [brand, persona] = await Promise.all([
      this.brandsService.findOne(
        scopedWhere(params.organizationId, { id: params.brandId }),
        'none',
      ),
      this.personasService.findOne(
        scopedWhere(params.organizationId, { brandId: params.brandId }),
      ),
    ]);
    const harnessPersona = this.normalizeHarnessPersona(persona);

    const brief = await this.harnessGenerationService.resolveTextBrief({
      additionalSources:
        params.sourceLines?.map((content, index) => ({
          content,
          id: `article-context-${index}`,
          kind: 'audience_signal',
        })) ?? [],
      brandId: params.brandId,
      contentType: params.contentType,
      includeContentMemory: true,
      objective: params.objective,
      organizationId: params.organizationId,
      persona: harnessPersona,
      topic: params.topic,
      userId: params.userId,
    });
    if (!brief) {
      return { promptBuilder: {} };
    }
    const notice = briefFallbackNotice(brief);

    // The context travels through workflow actions whose output contracts
    // validate it as a JSON document. Prompt-builder fields copied across as
    // `undefined` (a brand without a description) fail that validation, so
    // hand over the JSON form (API-GENFEED-AI-BF).
    return toActionJsonOutput({
      brief,
      ...(notice ? { notice } : {}),
      promptBuilder: buildPromptBuilderBrandContext({
        brand,
        persona: harnessPersona,
      }),
    });
  }

  async prepareExistingReview(
    article: ArticleDocument,
    organizationId: string,
    modelConfig: ArticleCycleModelConfig,
    userId: string,
    focus?: string,
  ): Promise<ArticleExistingReviewContext> {
    const harnessContext = await this.buildArticleHarnessContext({
      brandId: article.brandId ?? undefined,
      contentType: 'article',
      objective: 'authority',
      organizationId,
      sourceLines: focus ? [`review-focus: ${focus}`] : [],
      topic: this.getArticleLabel(article),
      userId,
    });

    return {
      article,
      ...(focus === undefined ? {} : { focus }),
      harnessContext,
      modelConfig,
      organizationId,
    };
  }

  async reviewExistingPrepared(
    context: ArticleExistingReviewContext,
    byok?: TextByokDispatch,
  ): Promise<{ billedCredits: number; review: ArticleReviewRubric }> {
    let billedCredits = 0;
    const review = await this.articleReviewService.reviewExistingArticle(
      context.article,
      context.organizationId,
      context.modelConfig,
      context.harnessContext,
      context.focus,
      (charge) => {
        billedCredits += charge.amount;
      },
      byok,
    );
    return { billedCredits, review };
  }

  private getArticleLabel(article: Pick<ArticleDocument, 'label'>): string {
    const label = article.label?.trim();

    return label ? label : this.defaultArticleLabel;
  }

  private normalizeHarnessPersona(
    persona: PersonaDocument | null | undefined,
  ): HarnessPersonaInput {
    if (!persona) {
      return null;
    }

    const personaRecord = persona as Record<string, unknown>;
    const normalizedPersona: NonNullable<HarnessPersonaInput> = {
      bio:
        typeof personaRecord.bio === 'string' ? personaRecord.bio : undefined,
      contentStrategy:
        personaRecord.contentStrategy as NonNullable<HarnessPersonaInput>['contentStrategy'],
      fleetSources: Array.isArray(personaRecord.fleetSources)
        ? (personaRecord.fleetSources as NonNullable<HarnessPersonaInput>['fleetSources'])
        : undefined,
      handle:
        typeof personaRecord.handle === 'string'
          ? personaRecord.handle
          : undefined,
      label: persona.label,
    };

    return normalizedPersona;
  }
}
