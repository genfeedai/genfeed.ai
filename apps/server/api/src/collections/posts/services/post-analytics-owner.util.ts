import type { PostDocument } from '@api/collections/posts/post.schema';
import type { LoggerService } from '@libs/logger/logger.service';

/** The ids analytics rows are written under, or null when the post lacks one. */
export function resolvePostAnalyticsOwner(
  post: PostDocument,
  logger: Pick<LoggerService, 'error'>,
): {
  brandId: string;
  organizationId: string;
  userId: string;
} | null {
  const { brandId, organizationId, userId } = post;

  if (!brandId || !organizationId || !userId) {
    logger.error(
      `Post ${post.id ?? 'unknown'} is missing resolvable owner ids for analytics`,
      {
        hasBrandId: Boolean(brandId),
        hasOrganizationId: Boolean(organizationId),
        hasUserId: Boolean(userId),
      },
    );
    return null;
  }

  return { brandId, organizationId, userId };
}
