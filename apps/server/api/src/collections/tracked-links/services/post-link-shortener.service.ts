import { LinkCardService } from '@api/collections/tracked-links/services/link-card.service';
import { TrackedLinksService } from '@api/collections/tracked-links/services/tracked-links.service';
import {
  extractPostUrls,
  replacePostUrls,
} from '@api/collections/tracked-links/utils/post-link-text.util';
import { getShortLinkBaseUrl } from '@api/collections/tracked-links/utils/short-link-base-url.util';
import { Platform } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Logger } from '@nestjs/common';

/** A post shortens at most this many distinct URLs; further ones stay as written. */
const MAX_SHORT_LINKS_PER_POST = 10;

/**
 * Platforms that publish an article body, not a caption. A reader and a search
 * engine see the body's own URLs, so a short link would replace the readable
 * address (and an image address) with a tracking redirect.
 */
const ARTICLE_BODY_PLATFORMS: ReadonlySet<string> = new Set([Platform.DEV_TO]);

export type PostLinkShorteningInput = {
  description: string;
  organizationId: string;
  platform?: string;
  postId: string;
};

/**
 * Shortens the URLs in a post caption so every click on them is counted for
 * that post.
 */
@Traced()
@Injectable()
export class PostLinkShortenerService {
  private readonly logger = new Logger(PostLinkShortenerService.name);

  constructor(
    private readonly trackedLinks: TrackedLinksService,
    private readonly linkCards: LinkCardService,
  ) {}

  /**
   * Safe to call again for the same post (a retry): an existing link for the
   * same destination is reused. A URL that cannot be shortened stays as
   * written and never blocks the caller.
   */
  async shortenPostLinks(input: PostLinkShorteningInput): Promise<string> {
    const { description, organizationId, platform, postId } = input;
    if (platform && ARTICLE_BODY_PLATFORMS.has(platform)) return description;
    const urls = extractPostUrls(description).slice(
      0,
      MAX_SHORT_LINKS_PER_POST,
    );
    if (urls.length === 0) return description;

    const { brandId, campaignName, isEnabled } =
      await this.trackedLinks.getPostLinkContext(postId, organizationId);
    if (!isEnabled) return description;

    const shortHost = new URL(getShortLinkBaseUrl()).host;
    const replacements = new Map<string, string>();

    for (const url of urls) {
      try {
        if (new URL(url).host === shortHost) continue;
        const link =
          (await this.trackedLinks.findPostLink(
            postId,
            organizationId,
            url,
            platform,
            campaignName,
          )) ??
          (await this.trackedLinks.generateTrackingLink(
            { brandId, campaignName, platform, postId, url },
            organizationId,
          ));
        replacements.set(url, link.shortUrl);
        // Ready before the network's crawler asks; publishing does not wait.
        void this.linkCards.getCard(link);
      } catch (error: unknown) {
        this.logger.warn(`Post link left unshortened: ${url}`, {
          error: error instanceof Error ? error.message : String(error),
          postId,
        });
      }
    }

    return replacePostUrls(description, replacements);
  }

  /**
   * The replies of a thread with their URLs shortened. A reply whose links
   * cannot be tracked is returned as written: a missed click count must never
   * block it.
   */
  async shortenThreadChildren<
    T extends { description?: string | null; id: string },
  >(
    children: T[],
    { organizationId, platform }: { organizationId: string; platform?: string },
  ): Promise<T[]> {
    return Promise.all(
      children.map(async (child) => {
        if (!child.description) return child;
        try {
          const description = await this.shortenPostLinks({
            description: child.description,
            organizationId,
            platform,
            postId: child.id,
          });
          return { ...child, description };
        } catch (error: unknown) {
          this.logger.warn('Reply links left unshortened', {
            error: error instanceof Error ? error.message : String(error),
            postId: child.id,
          });
          return child;
        }
      }),
    );
  }
}
