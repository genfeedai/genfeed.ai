import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { PostDocument } from '@api/collections/posts/post.schema';
import type { AccountGenerationIdentity } from '@api/collections/posts/services/post-account-generation.types';
import { orderedPostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { BrandRestrictedCaller } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { fromPrismaCredentialPlatform } from '@genfeedai/contracts';
import { needsScheduleRecovery } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { CHANNEL_VIDEO_GENERATION_SOURCE } from '@genfeedai/contracts/constants/channel-video.constant';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { ConflictException } from '@nestjs/common';

/** Resolve all inputs from the stopped post, never from a client-supplied media list. */
export const readRecoverySource = traced(
  'readRecoverySource',
  async (
    prisma: Pick<Prisma.TransactionClient, 'post'>,
    identity: AccountGenerationIdentity & BrandRestrictedCaller,
    postId: string,
    version?: string,
  ) => {
    const { brandId, organizationId } = identity;
    if (
      !brandId ||
      (identity.allowedBrandIds && !identity.allowedBrandIds.includes(brandId))
    )
      throw new NotFoundException('Post', postId);
    const post = await prisma.post.findFirst({
      where: scopedWhere(organizationId, {
        id: postId,
        brandId,
        parentId: null,
      }),
      select: {
        id: true,
        updatedAt: true,
        credentialId: true,
        category: true,
        description: true,
        label: true,
        platform: true,
        scheduledDate: true,
        lastAttemptAt: true,
        nextScheduledDate: true,
        targetError: true,
        targetExecutionState: true,
        ingredientLinks: orderedPostIngredientLinks({
          select: { id: true, generationSource: true, parentId: true },
        }),
      },
    });
    const platform = fromPrismaCredentialPlatform(post?.platform);
    if (!post?.credentialId || !platform)
      throw new NotFoundException('Post', postId);
    assertPlatformAvailable(post.platform);
    if (!needsScheduleRecovery(post, Date.now()))
      throw new ConflictException('This post no longer needs a new draft.');
    // A soft-deleted draft still owns its unique key. Its id starts a new
    // quote, so replaying the old request after deletion cannot buy another.
    const revision = post.updatedAt.toISOString();
    const prefix = ['recovery', brandId, post.id, revision].join(':');
    const deleted = await prisma.post.findFirst({
      where: scopedWhere(organizationId, {
        brandId,
        originalPostId: post.id,
        isDeleted: true,
        targetIdempotencyKey: { startsWith: prefix },
      }),
      select: { id: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const currentVersion = deleted
      ? [revision, deleted.id].join(':')
      : revision;
    if (version !== undefined && version !== currentVersion)
      throw new ConflictException(
        'This post changed. Check it before making a new draft.',
      );
    const topic =
      htmlToText(post.description ?? '').trim() || post.label?.trim();
    if (!topic)
      throw new ConflictException(
        'This post has no topic to use for a new draft.',
      );
    return {
      id: post.id,
      version: currentVersion,
      key: deleted ? [prefix, deleted.id].join(':') : prefix,
      dto: {
        credentialId: post.credentialId,
        topic: topic.slice(0, 10000),
        format: 'post' as const,
        count: 1,
      },
      platform,
      category: post.category,
      ingredients: post.ingredientLinks.map(({ ingredient }) =>
        ingredient.generationSource === CHANNEL_VIDEO_GENERATION_SOURCE &&
        ingredient.parentId
          ? ingredient.parentId
          : ingredient.id,
      ),
    };
  },
);
export type RecoverySource = Awaited<ReturnType<typeof readRecoverySource>>;

/** The organization queue claim serializes admission. Recheck the durable key
 * inside that claim, before reserving credits, including after a lost response. */
export const findRecoveryDraft = traced(
  'findRecoveryDraft',
  async (
    prisma: Pick<Prisma.TransactionClient, 'post'>,
    identity: AccountGenerationIdentity,
    source: RecoverySource,
  ): Promise<PostDocument | null> => {
    const post = await prisma.post.findFirst({
      where: scopedWhere(identity.organizationId, {
        brandId: identity.brandId,
        originalPostId: source.id,
        targetIdempotencyKey: source.key,
        isDeleted: undefined,
      }),
    });
    if (post?.isDeleted)
      throw new ConflictException('The draft for this post was deleted.');
    return post as PostDocument | null;
  },
);
