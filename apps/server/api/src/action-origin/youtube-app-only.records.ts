import {
  assertPlatformAvailable,
  isYoutubeHiddenFrom,
  isYoutubePlatform,
  YOUTUBE_SPELLINGS,
} from '@api/action-origin/youtube-app-only.policy';
import { scopedWhere } from '@api/index';
import { CredentialPlatform, type Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/*
 * Lookups for records that name their channel only by id. A disconnected
 * channel or a deleted post is still YouTube, so these reads include them.
 */

/** Which of these channels are YouTube; empty for a caller who may see them. */
export const findHiddenYoutubeCredentialIds = traced(
  'findHiddenYoutubeCredentialIds',
  async (
    client: Pick<Prisma.TransactionClient, 'credential'>,
    organizationId: string,
    credentialIds: readonly string[],
  ): Promise<ReadonlySet<string>> => {
    if (credentialIds.length === 0 || !isYoutubeHiddenFrom()) return new Set();
    const credentials = await client.credential.findMany({
      select: { id: true },
      where: scopedWhere(organizationId, {
        id: { in: [...new Set(credentialIds)] },
        isDeleted: undefined,
        platform: CredentialPlatform.YOUTUBE,
      }),
    });
    return new Set(credentials.map(({ id }) => id));
  },
);

/** Refuses an outside caller a record that belongs to a YouTube post. */
export const assertPostAvailable = traced(
  'assertPostAvailable',
  async (
    client: Pick<Prisma.TransactionClient, 'post'>,
    organizationId: string,
    postId: string | null | undefined,
  ): Promise<void> => {
    if (!postId || !isYoutubeHiddenFrom()) return;
    const post = await client.post.findFirst({
      select: { credential: { select: { platform: true } }, platform: true },
      where: scopedWhere(organizationId, { id: postId, isDeleted: undefined }),
    });
    assertPlatformAvailable(post?.platform);
    assertPlatformAvailable(post?.credential?.platform);
  },
);

/**
 * Whether a saved summary of this brand (or organization) may draw on YouTube,
 * for a caller who works without it. A summary keeps no list of its sources, so
 * this asks about the sources: any channel, post, reference post or measurement
 * on YouTube counts, and so does a measurement whose platform is unknown.
 */
export const hasHiddenYoutubeHistory = traced(
  'hasHiddenYoutubeHistory',
  async (
    client: Pick<
      Prisma.TransactionClient,
      'contentPerformance' | 'credential' | 'post' | 'sourcePost'
    >,
    organizationId: string,
    brandId?: string,
  ): Promise<boolean> => {
    if (!isYoutubeHiddenFrom()) return false;
    const brandWhere = brandId ? { brandId } : {};
    const select = { id: true } as const;
    const sources = await Promise.all([
      client.credential.findFirst({
        select,
        where: scopedWhere(organizationId, {
          ...(brandId ? { OR: [{ brandId }, { brandId: null }] } : {}),
          isDeleted: undefined,
          platform: CredentialPlatform.YOUTUBE,
        }),
      }),
      client.post.findFirst({
        select,
        where: scopedWhere(organizationId, {
          ...brandWhere,
          isDeleted: undefined,
          OR: [
            { platform: { in: YOUTUBE_SPELLINGS } },
            { credential: { is: { platform: CredentialPlatform.YOUTUBE } } },
          ],
        }),
      }),
      client.contentPerformance.findFirst({
        select,
        where: scopedWhere(organizationId, {
          ...brandWhere,
          isDeleted: undefined,
          OR: [{ platform: null }, { platform: { in: YOUTUBE_SPELLINGS } }],
        }),
      }),
      client.sourcePost.findFirst({
        select,
        where: scopedWhere(organizationId, {
          ...brandWhere,
          isDeleted: undefined,
          platform: { in: YOUTUBE_SPELLINGS },
        }),
      }),
    ]);
    return sources.some((source) => source !== null);
  },
);

/**
 * Which of these posts are known to be on another platform than YouTube. A post
 * that is missing, or that names no platform and no channel, is left out.
 */
export const findPostIdsKnownOffYoutube = traced(
  'findPostIdsKnownOffYoutube',
  async (
    client: Pick<Prisma.TransactionClient, 'post'>,
    organizationId: string,
    postIds: readonly string[],
  ): Promise<ReadonlySet<string>> => {
    if (postIds.length === 0) return new Set();
    const posts = await client.post.findMany({
      select: {
        credential: { select: { platform: true } },
        id: true,
        platform: true,
      },
      where: scopedWhere(organizationId, {
        id: { in: [...new Set(postIds)] },
        isDeleted: undefined,
      }),
    });
    return new Set(
      posts.flatMap(({ credential, id, platform }) => {
        const platforms = [platform, credential?.platform].filter(Boolean);
        return platforms.length > 0 && !platforms.some(isYoutubePlatform)
          ? [id]
          : [];
      }),
    );
  },
);
