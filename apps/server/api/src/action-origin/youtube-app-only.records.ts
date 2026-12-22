import {
  assertPlatformAvailable,
  isYoutubeHiddenFrom,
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
