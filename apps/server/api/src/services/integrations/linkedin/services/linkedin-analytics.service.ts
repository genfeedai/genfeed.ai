import { LINKEDIN_REST_VERSION } from '@api/services/integrations/linkedin/services/linkedin-image-upload.util';
import { LINKEDIN_MEMBER_POST_ANALYTICS_SCOPE } from '@api/services/integrations/linkedin/utils/linkedin-auth-scopes.util';
import {
  captureLearningMetrics,
  type LearningMetrics,
} from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

interface LinkedInReactionCounts {
  celebrate?: number;
  curious?: number;
  funny?: number;
  insightful?: number;
  like?: number;
  love?: number;
  support?: number;
}

/**
 * Whether LinkedIn's member post statistics were read for a post. When they
 * were not, the numbers on the analytics are the older, partial ones and the
 * reason says why, so a missing permission never reads as zero.
 */
export type LinkedInMemberStatistics =
  | {
      isAvailable: true;
      sends?: number;
      followersGained?: number;
      profileViews?: number;
      impressions?: number;
      reach?: number;
      comments?: number;
      reactions?: number;
      reshares?: number;
      saves?: number;
      clicks?: number;
    }
  | { isAvailable: false; reason: string };

export interface LinkedInMediaAnalytics {
  learningMetrics?: LearningMetrics;
  clicks?: number;
  comments: number;
  engagementRate?: number;
  impressions?: number;
  likes: number;
  mediaType?: 'text' | 'image' | 'video' | 'article' | 'document' | 'mixed';
  memberStatistics?: LinkedInMemberStatistics;
  reach?: number;
  reactions?: LinkedInReactionCounts;
  saves?: number;
  shares?: number;
  views: number;
}

type ResolveLinkedInCredential = (
  organizationId: string,
  brandId: string,
  credentialId?: string,
) => Promise<{ accessToken?: string | null; grantedScopes?: string[] | null }>;

const LINKEDIN_MEMBER_ANALYTICS_URL =
  'https://api.linkedin.com/rest/memberCreatorPostAnalytics';
const LINKEDIN_POST_URN_PATTERN = /^urn:li:(share|ugcPost):[A-Za-z0-9_-]+$/;

const LINKEDIN_MEMBER_METRICS = [
  'IMPRESSION',
  'MEMBERS_REACHED',
  'REACTION',
  'COMMENT',
  'RESHARE',
  'POST_SAVE',
  'POST_SEND',
  'FOLLOWER_GAINED_FROM_CONTENT',
  'PROFILE_VIEW_FROM_CONTENT',
  'LINK_CLICKS',
] as const;

type LinkedInMemberMetric = (typeof LINKEDIN_MEMBER_METRICS)[number];

/**
 * Build the Rest.li entity finder for one post. The URN is encoded inside the
 * parentheses, which an HTTP params object would encode a second time.
 */
function buildMemberAnalyticsUrl(
  postUrn: string,
  metric: LinkedInMemberMetric,
): string {
  const kind = postUrn.startsWith('urn:li:ugcPost:') ? 'ugc' : 'share';
  return `${LINKEDIN_MEMBER_ANALYTICS_URL}?q=entity&entity=(${kind}:${encodeURIComponent(postUrn)})&queryType=${metric}&aggregation=TOTAL`;
}

function readMetricCount(data: unknown): number | undefined {
  const elements =
    data && typeof data === 'object'
      ? (data as { elements?: unknown }).elements
      : undefined;
  const count = Array.isArray(elements)
    ? (elements[0] as { count?: unknown } | undefined)?.count
    : undefined;
  return typeof count === 'number' && Number.isFinite(count)
    ? count
    : undefined;
}

function describeMemberStatisticsFailure(error: unknown): string {
  const status = (error as { response?: { status?: unknown } } | null)?.response
    ?.status;
  if (status === 401 || status === 403) {
    return 'LinkedIn refused the member statistics request. Reconnect LinkedIn with analytics access.';
  }
  if (status === 404) {
    return 'LinkedIn has no member statistics for this post.';
  }
  if (status === 429) {
    return 'LinkedIn rate-limited the member statistics request. It is retried on the next collection.';
  }
  return 'LinkedIn member statistics could not be read for this post.';
}

@Traced()
export class LinkedInAnalyticsService {
  constructor(
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
    private readonly resolveCredential: ResolveLinkedInCredential,
  ) {}

  async getMediaAnalytics(
    organizationId: string,
    brandId: string,
    shareId: string,
    credentialId?: string,
  ): Promise<LinkedInMediaAnalytics> {
    const url = `LinkedInService ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.resolveCredential(
        organizationId,
        brandId,
        credentialId,
      );
      if (!credential.accessToken) {
        throw new Error('LinkedIn credential not found or invalid');
      }
      const accessToken = EncryptionUtil.decrypt(credential.accessToken);

      if (
        credential.grantedScopes?.includes(LINKEDIN_MEMBER_POST_ANALYTICS_SCOPE)
      ) {
        const memberAnalytics = await this.getMemberPostAnalytics(
          accessToken,
          shareId,
        );
        if (memberAnalytics.memberStatistics?.isAvailable) {
          return memberAnalytics;
        }
        return this.getLegacyMediaAnalytics(
          accessToken,
          shareId,
          memberAnalytics.memberStatistics,
        );
      }

      return this.getLegacyMediaAnalytics(accessToken, shareId, {
        isAvailable: false,
        reason: `This LinkedIn connection has no post statistics permission (${LINKEDIN_MEMBER_POST_ANALYTICS_SCOPE}). Reconnect LinkedIn with analytics access.`,
      });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Read a post's statistics from `memberCreatorPostAnalytics`. A metric that
   * LinkedIn does not return stays undefined rather than zero; when none
   * come back the result says member statistics were unavailable and why.
   */
  private async getMemberPostAnalytics(
    accessToken: string,
    postUrn: string,
  ): Promise<LinkedInMediaAnalytics> {
    const unavailable = (reason: string): LinkedInMediaAnalytics => ({
      comments: 0,
      likes: 0,
      memberStatistics: { isAvailable: false, reason },
      views: 0,
    });
    if (!LINKEDIN_POST_URN_PATTERN.test(postUrn)) {
      return unavailable(
        'LinkedIn member statistics need a share or ugcPost URN for this post.',
      );
    }

    let firstFailure: unknown;
    const counts = new Map<LinkedInMemberMetric, number>();
    await Promise.all(
      LINKEDIN_MEMBER_METRICS.map(async (metric) => {
        try {
          const response = await firstValueFrom(
            this.httpService.get(buildMemberAnalyticsUrl(postUrn, metric), {
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Linkedin-Version': LINKEDIN_REST_VERSION,
                'X-Restli-Protocol-Version': '2.0.0',
              },
            }),
          );
          const count = readMetricCount(response.data);
          if (count !== undefined) {
            counts.set(metric, count);
          }
        } catch (error: unknown) {
          firstFailure ??= error;
        }
      }),
    );

    if (counts.size === 0) {
      return unavailable(describeMemberStatisticsFailure(firstFailure));
    }

    const impressions = counts.get('IMPRESSION');
    const likes = counts.get('REACTION') ?? 0;
    const comments = counts.get('COMMENT') ?? 0;
    const shares = counts.get('RESHARE');
    const clicks = counts.get('LINK_CLICKS');
    const totalEngagements = likes + comments + (shares ?? 0) + (clicks ?? 0);
    const engagementRate =
      impressions && impressions > 0
        ? Number(((totalEngagements / impressions) * 100).toFixed(2))
        : undefined;

    return {
      learningMetrics: captureLearningMetrics(
        {
          clickCount: clicks,
          commentCount: comments,
          impressionCount: impressions,
          likeCount: likes,
          shareCount: shares,
        },
        {
          clicks: 'clickCount',
          comments: 'commentCount',
          impressions: 'impressionCount',
          likes: 'likeCount',
          shares: 'shareCount',
        },
      ),
      clicks,
      comments,
      engagementRate:
        engagementRate && engagementRate > 0 ? engagementRate : undefined,
      impressions,
      likes,
      memberStatistics: {
        isAvailable: true,
        impressions,
        clicks,
        reach: counts.get('MEMBERS_REACHED'),
        comments: counts.get('COMMENT'),
        reactions: counts.get('REACTION'),
        reshares: shares,
        saves: counts.get('POST_SAVE'),
        sends: counts.get('POST_SEND'),
        followersGained: counts.get('FOLLOWER_GAINED_FROM_CONTENT'),
        profileViews: counts.get('PROFILE_VIEW_FROM_CONTENT'),
      },
      reach: counts.get('MEMBERS_REACHED'),
      saves: counts.get('POST_SAVE'),
      shares,
      views: impressions ?? 0,
    };
  }

  /** The statistics read before member post analytics: partial for a profile. */
  private async getLegacyMediaAnalytics(
    accessToken: string,
    shareId: string,
    memberStatistics: LinkedInMemberStatistics | undefined,
  ): Promise<LinkedInMediaAnalytics> {
    const [socialActionsResponse, shareStatsResponse] = await Promise.all([
      firstValueFrom(
        this.httpService.get(
          `https://api.linkedin.com/v2/socialActions/${shareId}`,
          {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'X-Restli-Protocol-Version': '2.0.0',
            },
          },
        ),
      ).catch(() => null),
      firstValueFrom(
        this.httpService.get(
          `https://api.linkedin.com/v2/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${shareId}`,
          {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'X-Restli-Protocol-Version': '2.0.0',
            },
          },
        ),
      ).catch(() => null),
    ]);
    const socialActions = socialActionsResponse?.data || {};
    const shareStats = shareStatsResponse?.data?.elements?.[0] || {};
    const reactionsSummary = socialActions.reactionsSummary || {};
    const reactions: Record<string, number> = {};

    if (reactionsSummary.aggregatedTotalReactions) {
      for (const [reactionType, count] of Object.entries(
        reactionsSummary.aggregatedTotalReactions,
      )) {
        const type = reactionType.toLowerCase().replace('reaction_type_', '');
        if (typeof count === 'number') {
          reactions[type] = count;
        }
      }
    }

    const totalEngagements =
      (socialActions.likeCount || 0) +
      (socialActions.commentCount || 0) +
      (shareStats.shareCount || 0) +
      (shareStats.clickCount || 0);
    const impressions =
      shareStats.impressionCount || socialActions.viewCount || 0;
    const engagementRate =
      impressions > 0 ? (totalEngagements / impressions) * 100 : 0;

    return {
      learningMetrics: captureLearningMetrics(
        { ...socialActions, ...shareStats },
        {
          impressions: 'impressionCount',
          likes: 'likeCount',
          comments: 'commentCount',
          shares: 'shareCount',
          clicks: 'clickCount',
        },
      ),
      clicks: shareStats.clickCount || undefined,
      comments: socialActions.commentCount || shareStats.commentCount || 0,
      engagementRate:
        engagementRate > 0 ? Number(engagementRate.toFixed(2)) : undefined,
      impressions: impressions || undefined,
      likes: socialActions.likeCount || shareStats.likeCount || 0,
      mediaType: undefined,
      reach: shareStats.uniqueImpressionsCount || undefined,
      reactions:
        Object.keys(reactions).length > 0
          ? (reactions as LinkedInReactionCounts)
          : undefined,
      memberStatistics,
      shares: shareStats.shareCount || undefined,
      views: socialActions.viewCount || shareStats.impressionCount || 0,
    };
  }
}
