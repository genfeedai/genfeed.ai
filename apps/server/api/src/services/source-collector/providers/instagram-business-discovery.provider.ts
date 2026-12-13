import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import type { SourceTimelineProvider } from '@api/services/source-collector/source-collector.interface';
import type {
  CollectedSourcePost,
  SourceCollectContext,
  SourceCollectResult,
  SourcePostMediaSet,
} from '@api/services/source-collector/source-collector.types';
import { normalizeSourcePostFlags } from '@api/services/source-collector/source-post-flags';
import { SocialSourcePlatform } from '@genfeedai/contracts';
import { readNonEmptyString } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const DISCOVERY_MEDIA_LIMIT = 50;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 50;
const REQUEST_TIMEOUT_MS = 15_000;

const DISCOVERY_MEDIA_FIELDS =
  'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count,view_count';

interface InstagramDiscoveryMediaNode {
  caption?: unknown;
  comments_count?: unknown;
  id?: unknown;
  like_count?: unknown;
  media_product_type?: unknown;
  media_type?: unknown;
  media_url?: unknown;
  permalink?: unknown;
  thumbnail_url?: unknown;
  timestamp?: unknown;
  view_count?: unknown;
}

interface InstagramBusinessDiscovery {
  followers_count?: unknown;
  id?: unknown;
  media?: { data?: InstagramDiscoveryMediaNode[] };
  media_count?: unknown;
  name?: unknown;
  username?: unknown;
}

interface InstagramBusinessDiscoveryResponse {
  business_discovery?: InstagramBusinessDiscovery;
  id?: unknown;
}

function readCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

function toContentType(node: InstagramDiscoveryMediaNode): string {
  const productType = readNonEmptyString(
    node.media_product_type,
  )?.toUpperCase();
  if (productType === 'REELS') {
    return 'reel';
  }
  const mediaType = readNonEmptyString(node.media_type)?.toUpperCase();
  if (mediaType === 'VIDEO') {
    return 'video';
  }
  return 'post';
}

/**
 * How complete the node's media is. Only a confirmed single photo or video
 * (`IMAGE`, `VIDEO`) is one item, whole when Graph shares its file. A carousel
 * is listed without its items here, and a missing or unrecognised type could
 * hide several, so their completeness stays unknown and saving them waits for
 * a sync through the account's own Instagram connection, which reads every
 * item.
 */
function readMediaSet(
  node: InstagramDiscoveryMediaNode,
  mediaUrl: string | undefined,
): SourcePostMediaSet | undefined {
  const mediaType = readNonEmptyString(node.media_type)?.toUpperCase();
  if (mediaType !== 'IMAGE' && mediaType !== 'VIDEO') {
    return undefined;
  }
  return { isComplete: Boolean(mediaUrl), itemCount: 1 };
}

function mapDiscoveryNode(
  node: InstagramDiscoveryMediaNode,
  discovery: InstagramBusinessDiscovery,
): CollectedSourcePost | undefined {
  const id = readNonEmptyString(node.id);
  if (!id) {
    return undefined;
  }
  const timestamp = readNonEmptyString(node.timestamp);
  const mediaUrl = readNonEmptyString(node.media_url);
  const thumbnailUrl = readNonEmptyString(node.thumbnail_url) ?? mediaUrl;
  const mediaSet = readMediaSet(node, mediaUrl);

  return {
    authorDisplayName: readNonEmptyString(discovery.name),
    authorFollowersCount: readCount(discovery.followers_count),
    ...normalizeSourcePostFlags(node),
    authorId: readNonEmptyString(discovery.id),
    authorUsername: readNonEmptyString(discovery.username),
    contentType: toContentType(node),
    contentUrl: readNonEmptyString(node.permalink),
    createdAt: timestamp ? new Date(timestamp) : undefined,
    id,
    ...(mediaSet ? { mediaSet } : {}),
    mediaUrls: mediaUrl ? [mediaUrl] : [],
    metrics: {
      comments: readCount(node.comments_count),
      likes: readCount(node.like_count),
      // Graph returns `view_count` on some media only; it counts paid and
      // organic views, so the promoted state stays unknown (null) above.
      views: readCount(node.view_count),
    },
    platform: SocialSourcePlatform.INSTAGRAM,
    text: readNonEmptyString(node.caption) ?? '',
    thumbnailUrl,
  };
}

/**
 * Graph Business Discovery provider for a competitor's professional
 * Instagram account (someone else's handle, read through the brand's own
 * connected credential — no separate authorization from the target needed).
 *
 * Business Discovery only exposes one nested `media` edge per request and
 * does not accept a top-level `after` cursor the way `/{ig-user-id}/media`
 * does; the nested edge does support `media.after(cursor)` in Graph's docs,
 * but that has not been exercised against a live account from this repo, so
 * this provider fetches a single bounded page (`media.limit(50)`, Graph's
 * per-edge cap) rather than risk pagination that silently drops or repeats
 * posts. Revisit with a confirmed cursor contract before raising the ceiling
 * above one page.
 *
 * Graph rejects Business Discovery for accounts that are not Instagram
 * professional (business/creator) accounts — this provider throws in that
 * case so the chain falls back to Apify.
 */
@Traced()
@Injectable()
export class InstagramBusinessDiscoveryProvider
  implements SourceTimelineProvider
{
  readonly name = 'brand-oauth' as const;
  readonly platforms = [SocialSourcePlatform.INSTAGRAM] as const;

  constructor(
    private readonly httpService: HttpService,
    private readonly instagramService: InstagramService,
  ) {}

  async canCollect(
    platform: SocialSourcePlatform,
    context: SourceCollectContext,
  ): Promise<boolean> {
    return (
      platform === SocialSourcePlatform.INSTAGRAM &&
      Boolean(context.organizationId) &&
      Boolean(context.brandId)
    );
  }

  async collectTimeline(
    platform: SocialSourcePlatform,
    handle: string,
    context: SourceCollectContext,
  ): Promise<SourceCollectResult> {
    if (!context.organizationId || !context.brandId) {
      throw new Error(
        'Instagram Business Discovery provider requires organizationId and brandId',
      );
    }
    const credential = await this.instagramService.getValidCredential(
      context.organizationId,
      context.brandId,
      context.credentialId,
    );
    const accessToken = EncryptionUtil.decrypt(credential.accessToken);
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, context.limit ?? DEFAULT_LIMIT),
    );

    const response = await firstValueFrom(
      this.httpService.get<InstagramBusinessDiscoveryResponse>(
        `${this.instagramService.getGraphApiBaseUrl()}/${credential.externalId}`,
        {
          params: {
            access_token: accessToken,
            fields: `business_discovery.username(${handle}){id,username,name,followers_count,media_count,media.limit(${DISCOVERY_MEDIA_LIMIT}){${DISCOVERY_MEDIA_FIELDS}}}`,
          },
          timeout: REQUEST_TIMEOUT_MS,
        },
      ),
    );

    const discovery = response.data?.business_discovery;
    if (!discovery) {
      throw new Error(
        `Instagram Business Discovery returned no data for @${handle}`,
      );
    }

    const nodes = Array.isArray(discovery.media?.data)
      ? discovery.media.data
      : [];

    const posts: CollectedSourcePost[] = [];
    for (const node of nodes) {
      const post = mapDiscoveryNode(node, discovery);
      if (!post) {
        continue;
      }
      if (context.sinceId && post.id === context.sinceId) {
        break;
      }
      if (
        context.since &&
        post.createdAt &&
        post.createdAt.getTime() < context.since.getTime()
      ) {
        break;
      }
      posts.push(post);
      if (posts.length >= limit) {
        break;
      }
    }

    return {
      handle: readNonEmptyString(discovery.username) ?? handle,
      platform,
      posts,
      provider: 'brand-oauth',
    };
  }
}
