import { LinkCardService } from '@api/collections/tracked-links/services/link-card.service';
import { PostLinkShortenerService } from '@api/collections/tracked-links/services/post-link-shortener.service';
import { TrackedLinksService } from '@api/collections/tracked-links/services/tracked-links.service';
import type { PrismaService } from '@libs/prisma/prisma.service';

/** The link shortener a delivery uses on the captions it is about to send. */
export function createPostLinkShortener(
  prisma: PrismaService,
): PostLinkShortenerService {
  return new PostLinkShortenerService(
    new TrackedLinksService(prisma),
    new LinkCardService(prisma),
  );
}
