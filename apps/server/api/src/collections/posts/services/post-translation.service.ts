import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { assertAgentPostRoom } from '@api/collections/posts/services/agent-post-limit.util';
import {
  channelValidationIssues,
  toChannelMedia,
} from '@api/collections/posts/services/post-channel-media.util';
import type { PostCreateInput } from '@api/collections/posts/services/post-create.types';
import {
  buildPostTranslationMessages,
  buildPostTranslationSchema,
  countTranslationCharacters,
  type PostTranslationText,
} from '@api/collections/posts/services/post-translation';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { assertOrganizationCreditsAvailable } from '@api/helpers/utils/credits/organization-credits-gate.util';
import {
  buildStructuredResponseFormat,
  runStructuredCompletion,
  toStructuredJsonSchema,
} from '@api/services/integrations/llm/structured-output.util';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import { parsePlatform, TargetExecutionState } from '@genfeedai/contracts';
import { validateChannelTargetSettings } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import {
  LLM_DEFAULTS,
  POST_TRANSLATION_MAX_CHARACTERS,
  POST_TRANSLATION_MAX_POSTS,
  postTranslationCredits,
} from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

export interface TranslatePostParams {
  /** Set when a content agent asks, so the drafts count for its limits. */
  agentRun?: { strategyId: string; workflowExecutionId?: string };
  languages: ContentLanguage[];
  organizationId: string;
  postId: string;
  userId: string;
}

export interface TranslatePostResult {
  /** Credits owed for the languages that were saved. */
  creditCost: number;
  /** One draft per saved language: the post itself, or the thread's root. */
  drafts: PostDocument[];
  failedLanguages: ContentLanguage[];
}

/**
 * Translates a post, or the whole thread it belongs to, into other languages.
 * Each language becomes its own draft linked to the source; nothing is
 * scheduled or published.
 */
@Traced()
@Injectable()
export class PostTranslationService {
  constructor(
    private readonly logger: LoggerService,
    private readonly postsService: PostsService,
    private readonly openRouterService: OpenRouterService,
    private readonly creditsUtilsService: CreditsUtilsService,
  ) {}

  async translate(params: TranslatePostParams): Promise<TranslatePostResult> {
    const thread = await this.loadThread(params);
    const texts = thread.map(toTranslationText);
    const characters = this.assertTranslatable(thread, texts, params.languages);

    if (params.agentRun)
      await assertAgentPostRoom(
        this.postsService.prisma,
        { ...params.agentRun, organizationId: params.organizationId },
        params.languages.map((language) => ({
          id: language,
          language,
          originalPostId: thread[0].id,
        })),
      );
    await assertOrganizationCreditsAvailable(
      this.creditsUtilsService,
      params.organizationId,
      postTranslationCredits(characters, params.languages.length),
    );

    const outcomes = await Promise.allSettled(
      params.languages.map(async (language) =>
        this.saveDraft(
          params,
          thread,
          language,
          await this.translateTexts(texts, language),
        ),
      ),
    );

    const drafts: PostDocument[] = [];
    const failedLanguages: ContentLanguage[] = [];
    outcomes.forEach((outcome, index) => {
      if (outcome.status === 'fulfilled') {
        drafts.push(outcome.value);
        return;
      }
      const language = params.languages[index];
      failedLanguages.push(language);
      this.logger.error('Post translation failed', outcome.reason, {
        language,
        postId: params.postId,
      });
    });

    if (drafts.length === 0) {
      // Another run took the last place meanwhile: say so, not "retry".
      for (const outcome of outcomes)
        if (
          outcome.status === 'rejected' &&
          outcome.reason instanceof ConflictException
        )
          throw outcome.reason;
      throw new ServiceUnavailableException({
        detail: 'The translation failed. Nothing was saved or charged. Retry.',
        title: 'Post translation failed',
      });
    }

    return {
      creditCost: postTranslationCredits(characters, drafts.length),
      drafts,
      failedLanguages,
    };
  }

  /** Root first, then its replies, each with the media it carries. */
  private async loadThread({
    organizationId,
    postId,
  }: TranslatePostParams): Promise<PostDocument[]> {
    const [root, ...replies] = await this.postsService.getFullThread(
      postId,
      organizationId,
      [PopulatePatterns.ingredientsMinimal],
      POST_TRANSLATION_MAX_POSTS + 1,
    );
    if (!root) {
      throw new NotFoundException('Post', postId);
    }
    if (replies.length >= POST_TRANSLATION_MAX_POSTS) {
      throw new BadRequestException({
        detail: `A thread of at most ${POST_TRANSLATION_MAX_POSTS} posts can be translated.`,
        title: 'Thread is too long to translate',
      });
    }

    // Thread replies come back without their media.
    const populatedReplies = await Promise.all(
      replies.map(async (reply) => {
        const populated = await this.postsService.findOne(
          { id: reply.id, isDeleted: false, organizationId },
          [PopulatePatterns.ingredientsMinimal],
        );
        if (!populated) {
          throw new NotFoundException('Post', reply.id);
        }
        return populated;
      }),
    );
    return [root, ...populatedReplies];
  }

  private assertTranslatable(
    thread: PostDocument[],
    texts: PostTranslationText[],
    languages: ContentLanguage[],
  ): number {
    const sourceLanguage = thread[0].language;
    if (languages.some((language) => language === sourceLanguage)) {
      throw new BadRequestException({
        detail: `The post is already in "${sourceLanguage}".`,
        title: 'Post is already in this language',
      });
    }
    if (!texts.some((text) => text.description.trim() || text.label.trim())) {
      throw new BadRequestException({
        detail: 'The post has no text to translate.',
        title: 'Nothing to translate',
      });
    }
    const characters = countTranslationCharacters(texts);
    if (characters > POST_TRANSLATION_MAX_CHARACTERS) {
      throw new BadRequestException({
        detail: `At most ${POST_TRANSLATION_MAX_CHARACTERS} characters can be translated at once; this post has ${characters}.`,
        title: 'Post is too long to translate',
      });
    }
    return characters;
  }

  private async translateTexts(
    texts: PostTranslationText[],
    language: ContentLanguage,
  ): Promise<Map<string, PostTranslationText>> {
    const schema = buildPostTranslationSchema(texts);
    const messages = buildPostTranslationMessages(texts, language);
    const output = await runStructuredCompletion({
      attempt: async (repair) => {
        const response = await this.openRouterService.chatCompletion({
          // A full-length thread in a longer language, plus reasoning headroom.
          max_tokens: 32_768,
          messages: repair
            ? [
                ...messages,
                { content: repair.previousRaw, role: 'assistant' },
                { content: repair.instruction, role: 'user' },
              ]
            : messages,
          model: LLM_DEFAULTS.productTextFallback,
          response_format: buildStructuredResponseFormat(
            'post_translation',
            toStructuredJsonSchema(schema),
          ),
        });
        return response.choices[0]?.message.content ?? null;
      },
      schema,
      schemaName: 'post_translation',
    });
    return new Map(output.posts.map((post) => [post.id, post]));
  }

  /** Saves one language as a draft thread, or leaves nothing behind. */
  private async saveDraft(
    params: TranslatePostParams,
    thread: PostDocument[],
    language: ContentLanguage,
    translations: Map<string, PostTranslationText>,
  ): Promise<PostDocument> {
    const draftIdBySourceId = new Map<string, string>();
    let root: PostDocument | undefined;

    try {
      for (const source of thread) {
        const draft = await this.postsService.create(
          this.buildDraft(
            params,
            source,
            language,
            translations.get(source.id),
            source.parentId
              ? draftIdBySourceId.get(source.parentId)
              : undefined,
          ),
        );
        root ??= draft;
        draftIdBySourceId.set(source.id, draft.id);
      }
    } catch (error: unknown) {
      if (root) {
        await this.postsService.remove(root.id);
      }
      throw error;
    }

    if (!root) {
      throw new NotFoundException('Post', params.postId);
    }
    return root;
  }

  private buildDraft(
    params: TranslatePostParams,
    source: PostDocument,
    language: ContentLanguage,
    translation: PostTranslationText | undefined,
    parentId: string | undefined,
  ): PostCreateInput {
    const text = toTranslationText(source);
    const description = text.description.trim()
      ? (translation?.description ?? '')
      : text.description;
    const label = (text.label.trim() && translation?.label) || 'Untitled';
    const settings = {
      ...readSettings(source),
      ...(text.thumbnailText.trim() && translation
        ? { thumbnailText: translation.thumbnailText }
        : {}),
    };
    const media = toChannelMedia(source);
    const platform = parsePlatform(source.platform);
    const validation = platform
      ? validateChannelTargetSettings({
          caption: description,
          media,
          platform,
          publishMode: 'draft',
          settings,
        })
      : undefined;

    return {
      agentStrategyId: params.agentRun?.strategyId,
      brandId: source.brandId,
      category: source.category as PostCreateInput['category'],
      credentialId: source.credentialId ?? null,
      description,
      format: source.format as PostCreateInput['format'],
      ingredients: media.map((item) => item.id),
      label,
      language,
      order: parentId ? source.order : 0,
      organizationId: params.organizationId,
      originalPostId: source.id,
      parentId,
      ...(platform ? { platform } : {}),
      targetExecutionState: TargetExecutionState.DRAFT,
      targetSettings: settings,
      ...(validation
        ? {
            targetValidationIssues: channelValidationIssues(validation),
            targetValidationState: validation.validationState,
          }
        : {}),
      threadDelayMinutes: source.threadDelayMinutes ?? undefined,
      timezone: source.timezone || 'UTC',
      userId: params.userId,
      workflowExecutionId: params.agentRun?.workflowExecutionId,
      ...(source.visibility
        ? { visibility: source.visibility as PostCreateInput['visibility'] }
        : {}),
    };
  }
}

function readSettings(
  source: PostDocument,
): Record<string, string | number | boolean | null> {
  const settings: unknown = source.targetSettings;
  return settings && typeof settings === 'object' && !Array.isArray(settings)
    ? (settings as Record<string, string | number | boolean | null>)
    : {};
}

function toTranslationText(source: PostDocument): PostTranslationText {
  const { thumbnailText } = readSettings(source);
  return {
    description: source.description ?? '',
    id: source.id,
    label: source.label ?? '',
    thumbnailText: typeof thumbnailText === 'string' ? thumbnailText : '',
  };
}
