import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { resolveGenerationBrandIdForCaller } from '@api/collections/api-keys/utils/resolve-generation-brand-for-caller.util';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { MembersService } from '@api/collections/members/services/members.service';
import type { CreateNewsDraftDto } from '@api/collections/news-radar/dto/create-news-draft.dto';
import type {
  GeneratedNewsArticle,
  GeneratedNewsImage,
} from '@api/collections/news-radar/interfaces/news-radar.interfaces';
import {
  newsArticlePrompt,
  newsImagePrompt,
} from '@api/collections/news-radar/utils/news-draft-prompt.util';
import type { PostCreateInput } from '@api/collections/posts/services/post-create.types';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { runIdempotent } from '@api/helpers/utils/idempotency/idempotency.util';
import {
  AGENT_GENERATION_GATEWAY,
  type IAgentGenerationGateway,
} from '@api/services/agent-orchestrator/gateway/agent-generation-gateway.interface';
import {
  isPlainMediaResponseRecord,
  readArticleResource,
  readMediaResponseString,
  readUsableCdnAssetUrl,
  toMediaResponseRecord,
} from '@api/services/agent-orchestrator/tools/agent-media-generation-response-readers';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import { CacheService } from '@api/services/cache/cache.service';
import type { CreateManualReviewTurboRunDto } from '@api/services/turbo-run/dto/create-manual-review-turbo-run.dto';
import { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ActivitySource,
  ContentFormat,
  CredentialPlatform,
  Platform,
  PostCategory,
  PostEntityModel,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  X_POST_FORMAT_ARTICLE,
  X_POST_FORMAT_SETTING_KEY,
} from '@genfeedai/contracts/api-types/contracts';
import {
  DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
  resolveAgentGenerationDimensions,
} from '@genfeedai/contracts/constants';
import type {
  INewsDraftResult,
  NewsDraftKind,
} from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { BadGatewayException, Inject, Injectable } from '@nestjs/common';

const NEWS_WORKFLOW_NAME = 'News radar';

type ReviewItem = CreateManualReviewTurboRunDto['items'][number];

/**
 * Turns one news story a member clicked into one draft that waits in
 * Publishing > Approvals. It publishes nothing. A click is identified by its
 * request key: repeating it returns the same draft, and a hand-off that failed
 * after a paid generation is finished without generating again.
 */
@Traced()
@Injectable()
export class NewsDraftService {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly brandsService: BrandsService,
    private readonly cacheService: CacheService,
    private readonly configService: ConfigService,
    @Inject(AGENT_GENERATION_GATEWAY)
    private readonly generationGateway: IAgentGenerationGateway,
    private readonly membersService: MembersService,
    private readonly postsService: PostsService,
    private readonly prisma: PrismaService,
    private readonly turboRuns: TurboRunService,
  ) {}

  /** Puts an already written post draft in the review queue, once. */
  async queuePost(
    dto: CreateNewsDraftDto,
    user: AuthenticatedUser,
    postId: string,
  ): Promise<INewsDraftResult> {
    const { organizationId } = user;
    const post = await this.prisma.post.findFirst({
      select: {
        description: true,
        label: true,
        platform: true,
        promptUsed: true,
        reviewTurboRunId: true,
      },
      where: scopedWhere(organizationId, { brandId: dto.brandId, id: postId }),
    });
    if (!post) throw new NotFoundException('News draft');
    if (post.reviewTurboRunId)
      return { kind: 'post', postId, turboRunId: post.reviewTurboRunId };
    const turboRunId = await this.queue(dto, user, dto.brandId, {
      caption: post.description,
      format: 'post',
      label: post.label ?? dto.title,
      platform: dto.platform ?? Platform.TWITTER,
      postId,
      prompt: post.promptUsed ?? dto.title,
    });
    return { kind: 'post', postId, turboRunId };
  }

  async draftImage(
    dto: CreateNewsDraftDto,
    user: AuthenticatedUser,
  ): Promise<INewsDraftResult> {
    return this.draftOnce('image', dto, user, async (brandId, draftKey) => {
      const prompt = newsImagePrompt(dto);
      const image = await runIdempotent(
        this.cacheService,
        `${draftKey}:generate`,
        () => this.generateImage(prompt, brandId, user),
      );
      await this.queue(dto, user, brandId, {
        caption: `${dto.title}\n\n${dto.url}`,
        format: ContentFormat.IMAGE,
        ingredientId: image.ingredientId,
        label: dto.title,
        mediaUrl: image.mediaUrl,
        platform: dto.platform ?? Platform.TWITTER,
        prompt,
        targetIdempotencyKey: draftKey,
      });
    });
  }

  async draftArticle(
    dto: CreateNewsDraftDto,
    user: AuthenticatedUser,
  ): Promise<INewsDraftResult> {
    return this.draftOnce('article', dto, user, async (brandId, draftKey) => {
      const prompt = newsArticlePrompt(dto);
      const article = await runIdempotent(
        this.cacheService,
        `${draftKey}:generate`,
        () => this.generateArticle(prompt, brandId, user),
      );
      const label = article.label || dto.title;
      const saved = await this.findDraft(
        user.organizationId,
        brandId,
        draftKey,
      );
      const postId =
        saved?.id ??
        String(
          (
            await this.postsService.create({
              brandId,
              category: PostCategory.ARTICLE,
              description: article.content,
              entityArticleId: article.id,
              entityModel: PostEntityModel.ARTICLE,
              ingredients: [],
              label,
              organizationId: user.organizationId,
              platform: CredentialPlatform.TWITTER,
              promptUsed: prompt,
              targetExecutionState: TargetExecutionState.DRAFT,
              targetIdempotencyKey: draftKey,
              targetSettings: {
                [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_ARTICLE,
              },
              userId: user.userId ?? user.id,
              visibility: PostVisibility.PUBLIC,
            } as PostCreateInput)
          ).id,
        );
      await this.queue(dto, user, brandId, {
        caption: article.content,
        format: 'article',
        label,
        platform: Platform.TWITTER,
        postId,
        prompt,
      });
    });
  }

  private async draftOnce(
    kind: Exclude<NewsDraftKind, 'post'>,
    dto: CreateNewsDraftDto,
    user: AuthenticatedUser,
    draft: (brandId: string, draftKey: string) => Promise<void>,
  ): Promise<INewsDraftResult> {
    const { organizationId } = user;
    const brandId = await resolveGenerationBrandIdForCaller({
      explicitBrandId: dto.brandId,
      noApiKeyDefaultBrandMessage: 'Choose a brand for this draft.',
      noBrandMessage: 'Choose a brand for this draft.',
      services: {
        apiKeysService: this.apiKeysService,
        brandsService: this.brandsService,
        membersService: this.membersService,
      },
      user,
    });
    // The resolver falls back to the member's current brand; a draft is only
    // ever written for the brand that was asked for.
    if (brandId !== dto.brandId) throw new NotFoundException('Brand');
    const draftKey = `news-draft:${kind}:${organizationId}:${brandId}:${dto.requestKey}`;
    return runIdempotent(this.cacheService, draftKey, async () => {
      let post = await this.findDraft(organizationId, brandId, draftKey);
      if (!post?.reviewTurboRunId) {
        await draft(brandId, draftKey);
        post = await this.findDraft(organizationId, brandId, draftKey);
      }
      if (!post?.reviewTurboRunId) throw new NotFoundException('News draft');
      return { kind, postId: post.id, turboRunId: post.reviewTurboRunId };
    });
  }

  private findDraft(
    organizationId: string,
    brandId: string,
    targetIdempotencyKey: string,
  ): Promise<{ id: string; reviewTurboRunId: string | null } | null> {
    return this.prisma.post.findFirst({
      select: { id: true, reviewTurboRunId: true },
      where: scopedWhere(organizationId, { brandId, targetIdempotencyKey }),
    });
  }

  private async queue(
    dto: CreateNewsDraftDto,
    user: AuthenticatedUser,
    brandId: string,
    item: ReviewItem,
  ): Promise<string> {
    const run = await this.turboRuns.createManualReviewTurboRun(
      {
        brandId,
        items: [
          {
            ...item,
            opportunitySourceType: 'event',
            opportunitySourceUrl: dto.url,
            opportunityTopic: dto.title,
            sourceActionId: dto.requestKey,
            sourceWorkflowName: NEWS_WORKFLOW_NAME,
          },
        ],
      },
      user.userId ?? user.id,
      user.organizationId,
    );
    return run.id;
  }

  private async generateImage(
    prompt: string,
    brandId: string,
    user: AuthenticatedUser,
  ): Promise<GeneratedNewsImage> {
    const { height, width } = resolveAgentGenerationDimensions(
      DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
    );
    const response = toMediaResponseRecord(
      await this.generationGateway.generateImage({
        body: { height, text: prompt, width },
        creditsAttribution: {
          description: 'News image generation',
          source: ActivitySource.IMAGE_GENERATION,
        },
        principal: this.principal(brandId, user),
      }),
    );
    const ingredientId = readMediaResponseString(response, 'id');
    if (!ingredientId)
      throw new BadGatewayException('The image could not be started.');
    const endpoint = this.configService.ingredientsEndpoint;
    return {
      ingredientId,
      // Still rendering: the finished image is always stored at this address.
      mediaUrl:
        readUsableCdnAssetUrl(response, endpoint) ??
        `${endpoint}/images/${ingredientId}`,
    };
  }

  private async generateArticle(
    prompt: string,
    brandId: string,
    user: AuthenticatedUser,
  ): Promise<GeneratedNewsArticle> {
    const resource = readArticleResource(
      toMediaResponseRecord(
        await this.generationGateway.generateArticle({
          body: { count: 1, prompt, type: 'standard' },
          principal: this.principal(brandId, user),
        }),
      ),
    );
    const attributes = isPlainMediaResponseRecord(resource?.attributes)
      ? resource.attributes
      : (resource ?? {});
    const id =
      readOptionalString(resource?.id) ?? readOptionalString(attributes.id);
    const content = readOptionalString(attributes.content);
    if (!id || !content)
      throw new BadGatewayException('The article came back empty.');
    return { content, id, label: readOptionalString(attributes.label) ?? '' };
  }

  private principal(brandId: string, user: AuthenticatedUser) {
    return {
      brandId,
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    };
  }
}
