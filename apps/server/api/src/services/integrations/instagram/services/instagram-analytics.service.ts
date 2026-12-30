import { isInstagramMediaMissingError } from '@api/services/integrations/instagram/utils/instagram-error.util';
import { InstagramMediaType } from '@genfeedai/contracts';
import {
  captureLearningMetrics,
  type LearningMetrics,
} from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import type { InstagramCredentialResponse } from '@genfeedai/contracts/interfaces/integrations/instagram.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

export interface InstagramMediaAnalytics {
  learningMetrics?: LearningMetrics;
  comments: number;
  engagementRate?: number;
  impressions?: number;
  likes: number;
  mediaType?: InstagramMediaType;
  reach?: number;
  saves?: number;
  shares?: number;
  views: number;
}

export type InstagramCommentAnalytics = Pick<
  InstagramMediaAnalytics,
  'comments' | 'learningMetrics' | 'likes'
>;

export interface InstagramCommentState {
  isHidden: boolean;
  text?: string;
  writtenAt?: Date;
}

type ResolveInstagramCredential = (
  organizationId: string,
  brandId: string,
  credentialId: string,
) => Promise<InstagramCredentialResponse>;

@Traced()
export class InstagramAnalyticsService {
  constructor(
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
    private readonly graphUrl: string,
    private readonly apiVersion: string,
    private readonly resolveCredential: ResolveInstagramCredential,
  ) {}

  async getMediaAnalytics(
    organizationId: string,
    brandId: string,
    mediaId: string,
    credentialId: string,
  ): Promise<InstagramMediaAnalytics> {
    const url = `InstagramService ${CallerUtil.getCallerName()}`;

    try {
      const data = await this.readObject(
        organizationId,
        brandId,
        mediaId,
        credentialId,
        'like_count,comments_count,media_type,media_product_type,insights.metric(views,reach,saved,shares,total_interactions)',
      );
      const insights = data.insights?.data || [];
      const getInsightValue = (metricName: string): number => {
        const insight = (
          insights as Array<{
            name: string;
            values?: Array<{ value: number }>;
            total_value?: { value: number };
          }>
        ).find((item) => item.name === metricName);
        return insight?.values?.[0]?.value ?? insight?.total_value?.value ?? 0;
      };
      const views = getInsightValue('views');
      const reach = getInsightValue('reach');
      const saves = getInsightValue('saved');
      const shares = getInsightValue('shares');
      const totalInteractions = getInsightValue('total_interactions');
      const engagementRate =
        views > 0
          ? ((totalInteractions ||
              data.like_count + data.comments_count + saves) /
              views) *
            100
          : 0;
      let mediaType: InstagramMediaType | undefined;
      if (data.media_product_type === InstagramMediaType.REELS) {
        mediaType = InstagramMediaType.REELS;
      } else if (data.media_type) {
        mediaType = data.media_type as InstagramMediaType;
      }

      const rawInsights = Object.fromEntries(
        (
          insights as Array<{
            name: string;
            values?: Array<{ value: unknown }>;
            total_value?: { value: unknown };
          }>
        ).map((insight) => [
          insight.name,
          insight.values?.[0]?.value ?? insight.total_value?.value,
        ]),
      );
      return {
        learningMetrics: captureLearningMetrics(
          { ...data, ...rawInsights },
          {
            views: 'views',
            reach: 'reach',
            likes: 'like_count',
            comments: 'comments_count',
            shares: 'shares',
            saves: 'saved',
          },
        ),
        comments: data.comments_count || 0,
        engagementRate:
          engagementRate > 0 ? Number(engagementRate.toFixed(2)) : undefined,
        likes: data.like_count || 0,
        mediaType,
        reach: reach || undefined,
        saves: saves || undefined,
        shares: shares || undefined,
        views,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Comments are a different Graph object from media: they have likes and
   * replies, but no `comments_count` and no insights.
   */
  async getCommentAnalytics(
    organizationId: string,
    brandId: string,
    commentId: string,
    credentialId: string,
  ): Promise<InstagramCommentAnalytics> {
    const url = `InstagramService ${CallerUtil.getCallerName()}`;

    try {
      const data = await this.readObject(
        organizationId,
        brandId,
        commentId,
        credentialId,
        'like_count,replies.limit(50){id}',
      );
      // Graph omits the edge when a comment has no replies.
      const replies: number = data.replies?.data?.length ?? 0;
      return {
        comments: replies,
        learningMetrics: captureLearningMetrics(
          { like_count: data.like_count, replies },
          { comments: 'replies', likes: 'like_count', views: 'views' },
        ),
        likes: data.like_count || 0,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * A comment as Instagram has it now, or `null` when it was deleted. Meta gives
   * a deleted comment and one the login may not read the same answer, so the
   * account is read as well before the comment counts as gone. Throws when
   * neither could be established.
   */
  async readComment(
    organizationId: string,
    brandId: string,
    commentId: string,
    credentialId: string,
  ): Promise<InstagramCommentState | null> {
    try {
      const data = await this.readObject(
        organizationId,
        brandId,
        commentId,
        credentialId,
        'id,hidden,text,timestamp',
      );
      const writtenAt = new Date(data.timestamp);
      return {
        isHidden: data.hidden === true,
        text: typeof data.text === 'string' ? data.text : undefined,
        writtenAt: Number.isNaN(writtenAt.getTime()) ? undefined : writtenAt,
      };
    } catch (error: unknown) {
      if (
        isInstagramMediaMissingError(error) &&
        (await this.isAccountReadable(organizationId, brandId, credentialId))
      ) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Whether the login can still read its own account and list its media, the
   * same access a post read needs. Any failure answers false.
   */
  async isAccountReadable(
    organizationId: string,
    brandId: string,
    credentialId: string,
  ): Promise<boolean> {
    try {
      const { externalId } = await this.resolveCredential(
        organizationId,
        brandId,
        credentialId,
      );
      if (!externalId) {
        return false;
      }
      await this.readObject(
        organizationId,
        brandId,
        externalId,
        credentialId,
        'id,media.limit(1){id}',
      );
      return true;
    } catch (error: unknown) {
      this.loggerService.warn(
        `InstagramService ${CallerUtil.getCallerName()} could not read the account`,
        { credentialId, error },
      );
      return false;
    }
  }

  private async readObject(
    organizationId: string,
    brandId: string,
    objectId: string,
    credentialId: string,
    fields: string,
  ) {
    const credential = await this.resolveCredential(
      organizationId,
      brandId,
      credentialId,
    );
    const response = await firstValueFrom(
      this.httpService.get(`${this.graphUrl}/${this.apiVersion}/${objectId}`, {
        params: {
          access_token: EncryptionUtil.decrypt(credential.accessToken),
          fields,
        },
      }),
    );
    const data = response.data;
    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      typeof data.id !== 'string' ||
      data.id !== objectId
    )
      throw new Error('malformed_provider_response');
    return data;
  }
}
