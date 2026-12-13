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

const INSIGHTS_ERROR_PATTERN = /insight|permission|metric/i;

const PAGE_SIZE = 50;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
const REQUEST_TIMEOUT_MS = 15_000;

const MEDIA_FIELDS =
  'id,caption,media_type,media_product_type,media_url,thumbnail_url,timestamp,permalink,like_count,comments_count,shortcode,children{id,media_type,media_url,thumbnail_url}';
const MEDIA_INSIGHTS_FIELDS = `${MEDIA_FIELDS},insights.metric(views,reach,saved,shares,total_interactions)`;

interface InstagramGraphChildNode {
  id?: unknown;
  media_type?: unknown;
  media_url?: unknown;
  thumbnail_url?: unknown;
}

interface InstagramGraphMediaNode {
  caption?: unknown;
  children?: {
    data?: InstagramGraphChildNode[];
    paging?: { next?: unknown };
  };
  comments_count?: unknown;
  id?: unknown;
  insights?: {
    data?: Array<{ name?: unknown; values?: Array<{ value?: unknown }> }>;
  };
  like_count?: unknown;
  media_product_type?: unknown;
  media_type?: unknown;
  media_url?: unknown;
  permalink?: unknown;
  shortcode?: unknown;
  thumbnail_url?: unknown;
  timestamp?: unknown;
}

interface InstagramGraphMediaPage {
  data?: InstagramGraphMediaNode[];
  paging?: { cursors?: { after?: unknown }; next?: unknown };
}

function readCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

function readInsight(
  node: InstagramGraphMediaNode,
  metric: string,
): number | undefined {
  const entry = node.insights?.data?.find((item) => item.name === metric);
  return readCount(entry?.values?.[0]?.value);
}

function toContentType(node: InstagramGraphMediaNode): string {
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
 * The post's media files in order. A carousel's parent `media_url` is only its
 * first item, so each child's file is read instead; a child without one (a
 * removed or restricted item), or a list Graph split across pages, marks the
 * set incomplete rather than dropping items silently. Only a confirmed single
 * photo or video (`IMAGE`, `VIDEO`) counts as one item: a missing or
 * unrecognised type could hide several, so its set stays unmarked (unknown)
 * and saving it is refused.
 */
function readMedia(node: InstagramGraphMediaNode): {
  mediaSet?: SourcePostMediaSet;
  mediaUrls: string[];
} {
  const mediaType = readNonEmptyString(node.media_type)?.toUpperCase();
  if (mediaType !== 'CAROUSEL_ALBUM') {
    const mediaUrl = readNonEmptyString(node.media_url);
    const mediaUrls = mediaUrl ? [mediaUrl] : [];
    if (mediaType !== 'IMAGE' && mediaType !== 'VIDEO') {
      return { mediaUrls };
    }
    return {
      mediaSet: { isComplete: Boolean(mediaUrl), itemCount: 1 },
      mediaUrls,
    };
  }
  const children = Array.isArray(node.children?.data) ? node.children.data : [];
  const mediaUrls = children
    .map((child) => readNonEmptyString(child.media_url))
    .filter((url): url is string => Boolean(url));
  const isPaged = Boolean(readNonEmptyString(node.children?.paging?.next));
  return {
    mediaSet: {
      isComplete:
        children.length > 0 && mediaUrls.length === children.length && !isPaged,
      itemCount: children.length,
    },
    mediaUrls,
  };
}

function mapMediaNode(
  node: InstagramGraphMediaNode,
  handle: string,
  igUserId: string,
): CollectedSourcePost | undefined {
  const id = readNonEmptyString(node.id);
  if (!id) {
    return undefined;
  }
  const timestamp = readNonEmptyString(node.timestamp);
  const { mediaSet, mediaUrls } = readMedia(node);
  const thumbnailUrl =
    readNonEmptyString(node.thumbnail_url) ??
    readNonEmptyString(node.media_url) ??
    mediaUrls[0];
  const shortcode = readNonEmptyString(node.shortcode);

  return {
    ...normalizeSourcePostFlags(node),
    authorId: igUserId,
    authorUsername: handle,
    contentType: toContentType(node),
    contentUrl:
      readNonEmptyString(node.permalink) ??
      (shortcode ? `https://www.instagram.com/p/${shortcode}/` : undefined),
    createdAt: timestamp ? new Date(timestamp) : undefined,
    id,
    ...(mediaSet ? { mediaSet } : {}),
    mediaUrls,
    metrics: {
      comments: readCount(node.comments_count),
      impressions: readInsight(node, 'impressions'),
      likes: readCount(node.like_count),
      reach: readInsight(node, 'reach'),
      saves: readInsight(node, 'saved'),
      shares: readInsight(node, 'shares'),
      views: readInsight(node, 'views'),
    },
    platform: SocialSourcePlatform.INSTAGRAM,
    text: readNonEmptyString(node.caption) ?? '',
    thumbnailUrl,
  };
}

/**
 * Official Instagram Graph provider for the brand's own professional account.
 *
 * The Graph API only lists media for the authenticated account, so this
 * provider is own-account only: it requires the credential that owns the
 * handle and never serves third-party timelines (those stay on Apify).
 * Pagination walks `/{ig-user-id}/media` newest-first until the requested
 * limit or the `since` window is reached; insights are dropped (not the whole
 * page) when the account lacks the insights scope.
 */
@Traced()
@Injectable()
export class InstagramOfficialProvider implements SourceTimelineProvider {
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
      Boolean(context.brandId) &&
      Boolean(context.credentialId)
    );
  }

  async collectTimeline(
    platform: SocialSourcePlatform,
    handle: string,
    context: SourceCollectContext,
  ): Promise<SourceCollectResult> {
    if (!context.organizationId || !context.brandId || !context.credentialId) {
      throw new Error(
        'Instagram official provider requires organizationId, brandId and credentialId',
      );
    }
    const credential = await this.instagramService.getValidCredential(
      context.organizationId,
      context.brandId,
      context.credentialId,
    );
    const igUserId = credential.externalId;
    if (!igUserId) {
      throw new Error(
        'Instagram credential is missing its professional account id',
      );
    }
    const accessToken = EncryptionUtil.decrypt(credential.accessToken);
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, context.limit ?? DEFAULT_LIMIT),
    );

    let posts: CollectedSourcePost[];
    try {
      posts = await this.paginate(
        accessToken,
        igUserId,
        handle,
        limit,
        context,
        true,
      );
    } catch (error: unknown) {
      if (!isInsightsError(error)) {
        throw error;
      }
      posts = await this.paginate(
        accessToken,
        igUserId,
        handle,
        limit,
        context,
        false,
      );
    }

    return {
      handle,
      platform,
      posts,
      provider: 'brand-oauth',
    };
  }

  private async paginate(
    accessToken: string,
    igUserId: string,
    handle: string,
    limit: number,
    context: SourceCollectContext,
    isInsightsIncluded: boolean,
  ): Promise<CollectedSourcePost[]> {
    const collected: CollectedSourcePost[] = [];
    let after: string | undefined;

    while (collected.length < limit) {
      const page = await this.fetchPage(
        accessToken,
        igUserId,
        isInsightsIncluded,
        after,
      );
      const nodes = Array.isArray(page.data) ? page.data : [];
      if (nodes.length === 0) {
        break;
      }

      let isWindowExhausted = false;
      for (const node of nodes) {
        const post = mapMediaNode(node, handle, igUserId);
        if (!post) {
          continue;
        }
        if (context.sinceId && post.id === context.sinceId) {
          isWindowExhausted = true;
          break;
        }
        if (
          context.since &&
          post.createdAt &&
          post.createdAt.getTime() < context.since.getTime()
        ) {
          isWindowExhausted = true;
          break;
        }
        collected.push(post);
        if (collected.length >= limit) {
          break;
        }
      }

      after = readNonEmptyString(page.paging?.cursors?.after);
      if (
        isWindowExhausted ||
        !after ||
        !readNonEmptyString(page.paging?.next)
      ) {
        break;
      }
    }

    return collected;
  }

  private async fetchPage(
    accessToken: string,
    igUserId: string,
    isInsightsIncluded: boolean,
    after: string | undefined,
  ): Promise<InstagramGraphMediaPage> {
    const response = await firstValueFrom(
      this.httpService.get<InstagramGraphMediaPage>(
        `${this.instagramService.getGraphApiBaseUrl()}/${igUserId}/media`,
        {
          params: {
            access_token: accessToken,
            ...(after ? { after } : {}),
            fields: isInsightsIncluded ? MEDIA_INSIGHTS_FIELDS : MEDIA_FIELDS,
            limit: PAGE_SIZE,
          },
          timeout: REQUEST_TIMEOUT_MS,
        },
      ),
    );
    return response.data ?? {};
  }
}

/**
 * Graph rejects the whole media request when insights are requested without
 * the insights scope or on media that does not support them; retry without.
 */
function isInsightsError(error: unknown): boolean {
  const graphError = (
    error as { response?: { data?: { error?: { message?: unknown } } } }
  )?.response?.data?.error;
  const message =
    typeof graphError?.message === 'string' ? graphError.message : '';
  return INSIGHTS_ERROR_PATTERN.test(message);
}
