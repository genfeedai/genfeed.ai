import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { CreatePostDto } from '@api/collections/posts/dto/create-post.dto';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { assertPostBrandAccess } from '@api/collections/posts/services/post-draft-scope.util';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { assertYoutubeMemberApproval } from '@api/publish-approvals/youtube-member-approval';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { QuotaService } from '@api/services/quota/quota.service';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
  CredentialPlatform,
  fromPrismaCredentialPlatform,
  IngredientCategory,
  PostCategory,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { getChannelCapability } from '@genfeedai/contracts/api-types/contracts';
import {
  getSupportedPostVisibilities,
  resolveChannelTargetSettings,
} from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import { resolveDefaultTargetExecutionState } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { stripHtmlTags } from '@genfeedai/contracts/constants';
import type { LoggerService } from '@libs/logger/logger.service';
import { runAcrossBrands } from '@libs/prisma/brand-limit.context';
import { HttpException, HttpStatus } from '@nestjs/common';

const WHITESPACE_RUNS_PATTERN = /\s+/g;

/** Drafts an agent may save before a person claims its workspace (#6760). */
const MAX_UNCLAIMED_AGENT_DRAFTS = 20;

type PostCreateDependencies = {
  activityRecorder: ActivityRecorderService;
  credentialsService: CredentialsService;
  ingredientsService: IngredientsService;
  loggerService: LoggerService;
  postsService: PostsService;
  quotaService: QuotaService;
};

type PostCreateParams = {
  createPostDto: CreatePostDto;
  dependencies: PostCreateDependencies;
  identity: AuthenticatedUser;
};

function extractLabelFromText(text: string, maxLength: number = 50): string {
  if (!text || text.trim().length === 0) {
    return '';
  }

  const trimmed = stripHtmlTags(text, ' ')
    .replace(WHITESPACE_RUNS_PATTERN, ' ')
    .trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.length <= maxLength) {
    return trimmed;
  }

  const truncated = trimmed.substring(0, maxLength);
  const lastSpace = truncated.lastIndexOf(' ');
  if (lastSpace > maxLength * 0.7) {
    return `${truncated.substring(0, lastSpace)}...`;
  }
  return `${truncated}...`;
}

function getPostCategoryFromIngredient(
  ingredient: Pick<IngredientDocument, 'category'> | null,
): PostCategory {
  const category = String(ingredient?.category ?? '').toLowerCase();
  if (category === IngredientCategory.IMAGE.toLowerCase()) {
    return PostCategory.IMAGE;
  }
  if (category === IngredientCategory.VIDEO.toLowerCase()) {
    return PostCategory.VIDEO;
  }
  return PostCategory.TEXT;
}

async function assertUnclaimedAgentDraftLimit(
  prisma: PostsService['prisma'],
  organizationId: string,
): Promise<void> {
  // A workspace-wide cap: a brand-limited key counts every brand's drafts.
  const draftCount = await runAcrossBrands(() =>
    // tenant-scope-ignore: scoped to the organization; deleted drafts count too, so removing one never frees a place
    prisma.post.count({ where: { organizationId } }),
  );
  if (draftCount >= MAX_UNCLAIMED_AGENT_DRAFTS) {
    throw new HttpException(
      {
        detail: `This workspace holds up to ${MAX_UNCLAIMED_AGENT_DRAFTS} drafts until a person claims it`,
        title: 'Draft limit reached',
      },
      HttpStatus.FORBIDDEN,
    );
  }
}

export async function createPost({
  createPostDto,
  dependencies,
  identity,
}: PostCreateParams): Promise<PostDocument> {
  if (createPostDto.brandId) {
    await assertPostBrandAccess(
      dependencies.postsService.prisma,
      createPostDto.brandId,
      identity.organizationId,
    );
    identity = { ...identity, brandId: createPostDto.brandId };
  }
  if (identity.isUnclaimedAgent) {
    await assertUnclaimedAgentDraftLimit(
      dependencies.postsService.prisma,
      identity.organizationId,
    );
  }
  const requestedExecutionState = resolveDefaultTargetExecutionState({
    scheduledDate: createPostDto.scheduledDate,
    targetExecutionState: createPostDto.targetExecutionState,
  });
  const requestedVisibility = createPostDto.visibility ?? PostVisibility.PUBLIC;
  const credential = createPostDto.credentialId
    ? await dependencies.credentialsService.findOne({
        id: createPostDto.credentialId,
        ...(requestedExecutionState !== TargetExecutionState.DRAFT
          ? { isConnected: true }
          : {}),
        isDeleted: false,
        // A named brand was checked against the caller's key by the auth
        // guard; without one the key's brands bound the account.
        ...(createPostDto.brandId
          ? { brandId: createPostDto.brandId }
          : brandRestrictionWhere(identity)),
        organizationId: identity.organizationId,
      })
    : null;

  if (createPostDto.credentialId && !credential) {
    throw new HttpException(
      {
        detail: 'Credential not found',
        title: `Credential ${createPostDto.credentialId.toString()} not found`,
      },
      HttpStatus.NOT_FOUND,
    );
  }

  if (!createPostDto.brandId && credential?.brandId) {
    identity = { ...identity, brandId: credential.brandId };
  }

  if (!credential && requestedExecutionState !== TargetExecutionState.DRAFT) {
    throw new HttpException(
      'Connect an account before scheduling or publishing',
      HttpStatus.BAD_REQUEST,
    );
  }
  const domainPlatform = credential
    ? fromPrismaCredentialPlatform(String(credential.platform ?? ''))
    : createPostDto.platform;
  if (!domainPlatform) {
    throw new HttpException(
      'Choose a channel for this draft',
      HttpStatus.BAD_REQUEST,
    );
  }
  // An outside caller neither saves nor starts anything on YouTube.
  assertPlatformAvailable(domainPlatform);
  // A YouTube upload starts here for any non-draft post, so only a member's own
  // request in the app may skip the draft: MCP, API and agent callers save a draft.
  if (
    requestedExecutionState !== TargetExecutionState.DRAFT &&
    domainPlatform === CredentialPlatform.YOUTUBE
  ) {
    assertYoutubeMemberApproval('upload');
  }
  if (!credential && !getChannelCapability(domainPlatform)) {
    throw new HttpException(
      'Select a supported publishing channel',
      HttpStatus.BAD_REQUEST,
    );
  }
  if (
    !domainPlatform ||
    !getSupportedPostVisibilities(domainPlatform).includes(requestedVisibility)
  ) {
    throw new HttpException(
      {
        detail: `${domainPlatform} does not support ${requestedVisibility} visibility.`,
        title: 'Unsupported post visibility',
      },
      HttpStatus.BAD_REQUEST,
    );
  }

  // Media-kind and text-only-platform rules used to be a hardcoded platform
  // set here (THREADS/TWITTER/LINKEDIN only — wrong for e.g. an image on
  // YouTube, and drifted from the near-identical set in the thread-reply
  // controller). `postsService.create()` now runs the same channel contract
  // check every path that schedules a Post shares (#5193), so this only
  // needs to resolve ingredients before calling it.

  let firstIngredient: IngredientDocument | null = null;
  let ingredientIds: string[] = [];

  if (createPostDto.ingredients && createPostDto.ingredients.length > 0) {
    const ingredients = await dependencies.ingredientsService.findByIds(
      createPostDto.ingredients,
      identity.organizationId,
    );

    if (ingredients.length !== createPostDto.ingredients.length) {
      const foundIds = new Set(
        ingredients.map((ingredient) => ingredient.id.toString()),
      );
      const missingId = createPostDto.ingredients.find(
        (id) => !foundIds.has(id.toString()),
      );
      throw new HttpException(
        {
          detail:
            'Ingredient not found or does not belong to your organization',
          title: `Ingredient ${missingId?.toString()} not found`,
        },
        HttpStatus.NOT_FOUND,
      );
    }

    const ingredientMap = new Map(
      ingredients.map((ingredient) => [ingredient.id.toString(), ingredient]),
    );
    ingredientIds = createPostDto.ingredients.map((id) => id);
    firstIngredient =
      ingredientMap.get(createPostDto.ingredients[0].toString()) ?? null;
  } else if (createPostDto.campaign) {
    const campaignIngredients =
      await dependencies.ingredientsService.findApprovedImagesByCampaign(
        createPostDto.campaign,
        identity.organizationId,
        identity.brandId,
      );

    if (campaignIngredients.length === 0) {
      throw new HttpException(
        {
          detail:
            'No approved campaign images were found for the selected brand',
          title: `Campaign ${createPostDto.campaign} not found`,
        },
        HttpStatus.NOT_FOUND,
      );
    }

    ingredientIds = campaignIngredients.map((ingredient) => ingredient.id);
    [firstIngredient = null] = campaignIngredients;
  }

  if (credential && requestedExecutionState !== TargetExecutionState.DRAFT) {
    await dependencies.quotaService.verifyQuota(
      credential,
      identity.organizationId,
    );
  }

  const data = await dependencies.postsService.create({
    ...createPostDto,
    brandId: firstIngredient?.brandId ?? identity.brandId,
    category:
      createPostDto.category || getPostCategoryFromIngredient(firstIngredient),
    credentialId: createPostDto.credentialId,
    description: createPostDto.description || credential?.description || '',
    ingredients: ingredientIds,
    label:
      createPostDto.label?.trim() ||
      credential?.label ||
      (createPostDto.description?.trim()
        ? extractLabelFromText(createPostDto.description.trim())
        : ''),
    organizationId: firstIngredient?.organizationId ?? identity.organizationId,
    // credentials.platform is Prisma SCREAMING; posts.platform is lowercase.
    // fromPrismaCredentialPlatform already owns that mapping — an unknown
    // credential platform stays undefined rather than inventing a dual map.
    platform: domainPlatform,
    publicationDate: createPostDto.publicationDate,
    scheduledDate: createPostDto.scheduledDate,
    targetExecutionState: requestedExecutionState,
    // Only the settings this channel declares are kept (a Slack `channelId`).
    targetSettings: createPostDto.targetSettings
      ? resolveChannelTargetSettings(
          domainPlatform,
          createPostDto.targetSettings,
        )
      : undefined,
    tags: createPostDto.tags || [],
    userId: identity.userId,
    visibility: requestedVisibility,
  });

  // A thread reply or first comment is part of its parent post, not a post of
  // its own: it records no activity, so no "post created" toast links to it,
  // and it is never uploaded to YouTube as a video of its own.
  if (createPostDto.parentId) {
    return data;
  }

  await dependencies.activityRecorder.record({
    brandId: firstIngredient?.brandId ?? identity.brandId,
    entityId: data.id,
    entityModel: ActivityEntityModel.POST,
    key:
      requestedExecutionState === TargetExecutionState.SCHEDULED
        ? ActivityKey.POST_SCHEDULED
        : ActivityKey.POST_CREATED,
    organizationId: firstIngredient?.organizationId ?? identity.organizationId,
    source: ActivitySource.SCRIPT,
    userId: identity.userId,
    value: (data.id as string).toString(),
  });

  // Video uploads go through the async file queue immediately so YouTube's
  // native publishAt timer can schedule them. Image / carousel Community posts
  // publish via YouTubePublisherService when their scheduled time arrives.
  if (
    requestedExecutionState !== TargetExecutionState.DRAFT &&
    domainPlatform === CredentialPlatform.YOUTUBE &&
    data.category !== PostCategory.IMAGE
  ) {
    dependencies.postsService.handleYoutubePost(data).catch((error) => {
      dependencies.loggerService.error(
        `Failed to trigger YouTube upload for post ${data.id}: ${error.message}`,
        error.stack,
      );
    });
  }

  return data;
}
