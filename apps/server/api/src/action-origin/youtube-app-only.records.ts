import {
  assertPlatformAvailable,
  isYoutubeHiddenFrom,
} from '@api/action-origin/youtube-app-only.policy';
import { CredentialPlatform, type Prisma } from '@genfeedai/prisma';

/*
 * Lookups for records that name their channel only by id. A disconnected
 * channel or a deleted post is still YouTube, so these reads include them.
 */

/** Which of these channels are YouTube; empty for a caller who may see them. */
export async function findHiddenYoutubeCredentialIds(
  client: Pick<Prisma.TransactionClient, 'credential'>,
  organizationId: string,
  credentialIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (credentialIds.length === 0 || !isYoutubeHiddenFrom()) return new Set();
  const credentials = await client.credential.findMany({
    select: { id: true },
    where: {
      id: { in: [...new Set(credentialIds)] },
      organizationId,
      platform: CredentialPlatform.YOUTUBE,
    },
  });
  return new Set(credentials.map(({ id }) => id));
}

/** Refuses an outside caller a record that belongs to a YouTube post. */
export async function assertPostAvailable(
  client: Pick<Prisma.TransactionClient, 'post'>,
  organizationId: string,
  postId: string | null | undefined,
): Promise<void> {
  if (!postId || !isYoutubeHiddenFrom()) return;
  const post = await client.post.findFirst({
    select: { credential: { select: { platform: true } }, platform: true },
    where: { id: postId, organizationId },
  });
  assertPlatformAvailable(post?.platform);
  assertPlatformAvailable(post?.credential?.platform);
}
