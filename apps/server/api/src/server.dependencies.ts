import type { ByokProvider } from '@genfeedai/contracts';
import type {
  AnalyticsCollectionFailure,
  AnalyticsPersistenceContext,
  BreakoutPublicationSourceInput,
  BreakoutPublicationSourceV1,
} from '@genfeedai/contracts/interfaces';
import type { AnalyticsAccountCheck } from '@genfeedai/contracts/interfaces/analytics/analytics-collection-state.interface';
import type { LearningMetrics } from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import type { LearningPublicationSourceV1 } from '@genfeedai/contracts/interfaces/analytics/outlier-persistence.interface';
import type { Credential, Prisma, PrismaClient } from '@genfeedai/prisma';

export type {
  ConditionalCredentialWriter,
  ServerCredentialStore,
} from './collections/credentials/credentials.port';
export type {
  ServerLinkedInTrend,
  ServerLinkedInTrendResolver,
} from './services/integrations/linkedin/linkedin-trends.port';
export type {
  FollowUpPublishContext,
  FollowUpSource,
  IPublisher,
  MediaInfo,
  PostValidationResult,
  PreparedProviderUpload,
  PublishContext,
  PublisherPostInput,
  PublishResult,
  ThreadChild,
} from './services/integrations/publishers/interfaces/publisher.interface';
export {
  TIKTOK_APP_HANDOFF_SETTING,
  WORKFLOW_APPROVED_SCHEDULE_SETTING,
} from './services/integrations/publishers/interfaces/publisher.interface';
export type { ServerPublisherFactory } from './services/integrations/publishers/publisher-factory.port';
export type {
  ServerYoutubeUploader,
  YoutubeUploadPostInput,
} from './services/integrations/youtube/youtube-uploads.port';

export const SERVER_TOKENS = {
  activityRecorder: 'SERVER_ACTIVITY_RECORDER',
  analyticsCollectionState: 'SERVER_ANALYTICS_COLLECTION_STATE',
  byok: 'SERVER_BYOK',
  config: 'SERVER_CONFIG',
  credentials: 'SERVER_CREDENTIALS',
  customerInstances: 'SERVER_CUSTOMER_INSTANCES',
  instagram: 'SERVER_INSTAGRAM',
  linkedIn: 'SERVER_LINKEDIN',
  linkedInTrends: 'SERVER_LINKEDIN_TRENDS',
  logger: 'SERVER_LOGGER',
  mastodon: 'SERVER_MASTODON',
  pinterest: 'SERVER_PINTEREST',
  postAnalytics: 'SERVER_POST_ANALYTICS',
  prisma: 'SERVER_PRISMA',
  publisherFactory: 'SERVER_PUBLISHER_FACTORY',
  tiktok: 'SERVER_TIKTOK',
  twitter: 'SERVER_TWITTER',
  youtube: 'SERVER_YOUTUBE',
  youtubeUploads: 'SERVER_YOUTUBE_UPLOADS',
  brandMemorySync: 'SERVER_BRAND_MEMORY_SYNC',
} as const;

export interface ServerConfig {
  readonly apiUrl: string;
  get(key: string): string | undefined;
}

export interface ServerByokResolver {
  resolveApiKey(
    organizationId: string,
    provider: ByokProvider,
  ): Promise<{ apiKey: string; apiSecret?: string } | undefined>;
}

export interface ServerCustomerInstanceResolver {
  findRunningForOrg(
    orgId: string,
    role: 'voices' | 'videos' | 'llm',
  ): Promise<{ apiUrl?: string | null } | null>;
}

export interface ServerLogger {
  error(message: string, trace?: unknown, context?: unknown): void;
  log(message: string, context?: unknown): void;
  warn(message: string, context?: unknown): void;
}

export interface ServerTwitterAnalytics {
  /** Force refresh after a rejected token, even before its recorded expiry. */
  refreshToken: ServerTwitterAnalytics['getValidCredential'];
  /** Returns the credential, refreshing its OAuth2 token only when it is about to expire. */
  getValidCredential(
    organizationId: string,
    brandId: string,
    credentialId: string,
  ): Promise<Pick<Credential, 'accessToken'>>;
  /** `accessToken` is the decrypted OAuth2 user token of the posts' author. */
  getMediaAnalyticsBatch(
    tweetIds: string[],
    accessToken: string,
  ): Promise<Map<string, unknown>>;
}

/** Where the numbers of a captured reply go: to its comment. */
export interface ServerCapturedReplyAnalytics {
  record(
    reply: ServerCapturedReplyRef & { credentialId: string },
    analytics: unknown,
  ): Promise<void>;
  recordFailure(
    reply: ServerCapturedReplyRef,
    failure: AnalyticsCollectionFailure,
  ): Promise<void>;
}

export interface ServerCapturedReplyRef {
  brandId: string;
  id: string;
  organizationId: string;
}

export interface ServerYouTubeAnalytics {
  /** Whether the login still opens the channel it was connected to. */
  isAccountReadable: AnalyticsAccountCheck;
  getChannelDetails?(
    organizationId: string,
    brandId: string,
    authOrSkipRefresh?: unknown,
  ): Promise<{ subscriberCount?: number }>;
  getMediaAnalyticsBatch(
    organizationId: string,
    brandId: string,
    videoIds: string[],
    credentialId: string,
  ): Promise<Map<string, unknown>>;
}

export interface ServerSocialAnalytics {
  getMediaAnalytics(
    organizationId: string,
    brandId: string,
    externalId: string,
    credentialId: string,
  ): Promise<{
    learningMetrics?: LearningMetrics;
    clicks?: number;
    comments?: number;
    engagementRate?: number;
    impressions?: number;
    likes?: number;
    mediaType?: string;
    reach?: number;
    saves?: number;
    shares?: number;
    views?: number;
    [key: string]: unknown;
  }>;
}

/** A network whose answer for a missing post and whose login can be checked. */
export interface ServerRemovalAwareAnalytics extends ServerSocialAnalytics {
  /** Whether the login can still read its own account. */
  isAccountReadable: AnalyticsAccountCheck;
}

export interface ServerInstagramAnalytics extends ServerRemovalAwareAnalytics {
  /** Comments expose fewer metrics than media and reject media fields. */
  getCommentAnalytics: ServerSocialAnalytics['getMediaAnalytics'];
}

export interface ServerPostAnalytics {
  /** Legacy adapters may omit this port; they cannot produce breakout evidence. */
  prepareExposureObservation?(
    input: BreakoutPublicationSourceInput,
  ): Promise<BreakoutPublicationSourceV1 | null>;
  prepareLearningObservation(
    input: Pick<
      LearningPublicationSourceV1,
      | 'organizationId'
      | 'brandId'
      | 'credentialId'
      | 'postId'
      | 'platform'
      | 'externalId'
    >,
  ): Promise<LearningPublicationSourceV1 | null>;
  processInstagramAnalytics(
    postId: string,
    analytics: unknown,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void>;
  processLinkedInAnalytics(
    postId: string,
    analytics: unknown,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void>;
  processMastodonAnalytics(
    postId: string,
    analytics: unknown,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void>;
  processPinterestAnalytics(
    postId: string,
    analytics: unknown,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void>;
  processRedditAnalytics(
    postId: string,
    analytics: { score: number; comments: number; upvoteRatio?: number },
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void>;
  processTikTokAnalytics(
    postId: string,
    analytics: unknown,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void>;
  processTwitterAnalytics(
    postId: string,
    analytics: unknown,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void>;
  processYouTubeAnalytics(
    postId: string,
    analytics: unknown,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void>;
}

export interface ServerBrandMemorySync {
  detectThresholdAlerts(
    organizationId: string,
    brandId: string,
  ): Promise<
    Array<{
      type: 'spike' | 'drop';
      metric: 'engagementRate';
      recentAverage: number;
      baselineAverage: number;
      ratio: number;
    }>
  >;
  syncPostPerformance(
    organizationId: string,
    brandId: string,
    postId: string,
  ): Promise<void>;
}

interface ServerPostAnalyticsRecord {
  brandId: string | null;
  clicks: number | null;
  date: Date | string | number;
  id: string;
  engagementRate: number | null;
  impressions: number | null;
  platform: string | null;
  postId: string | null;
  totalComments: number | null;
  totalLikes: number | null;
  totalSaves: number | null;
  totalShares: number | null;
  totalViews: number | null;
  userId: string | null;
}

export interface ServerPrisma {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
  $transaction: PrismaClient['$transaction'];
  agentMessage: PrismaClient['agentMessage'];
  agentThread: PrismaClient['agentThread'];
  apiKey: PrismaClient['apiKey'];
  activity: PrismaClient['activity'];
  article: PrismaClient['article'];
  asset: PrismaClient['asset'];
  adCreativeMapping: PrismaClient['adCreativeMapping'];
  adPerformance: PrismaClient['adPerformance'];
  adWatchedAdvertiser: PrismaClient['adWatchedAdvertiser'];
  brand: PrismaClient['brand'];
  contentVersionPin: PrismaClient['contentVersionPin'];
  credential: PrismaClient['credential'];
  customerInstance: PrismaClient['customerInstance'];
  contentPerformance: {
    create(args: unknown): Promise<unknown>;
    findFirst(
      args: unknown,
    ): Promise<{ createdAt: Date; data: unknown } | null>;
    groupBy: PrismaClient['contentPerformance']['groupBy'];
    upsert(args: {
      where: Prisma.ContentPerformanceWhereUniqueInput;
      create: Prisma.ContentPerformanceUncheckedCreateInput;
      update: Prisma.ContentPerformanceUncheckedUpdateInput;
    }): Promise<unknown>;
  };
  lifecycleEmailDelivery: {
    findFirst(args: unknown): Promise<{
      id: string;
      email: string;
      sequence: string;
      step: string;
      triggerKey: string;
      status: string;
      scheduledFor: Date;
      metadata: unknown;
      user: {
        id: string;
        email: string | null;
        firstName: string | null;
        isDeleted: boolean;
      };
    } | null>;
    update(args: unknown): Promise<unknown>;
  };
  lifecycleEmailPreference: {
    create(args: unknown): Promise<{
      id: string;
      marketingUnsubscribedAt: Date | null;
      unsubscribeToken: string;
    }>;
    findUnique(args: unknown): Promise<{
      id: string;
      marketingUnsubscribedAt: Date | null;
      unsubscribeToken: string;
    } | null>;
    update(args: unknown): Promise<unknown>;
  };
  organization: PrismaClient['organization'];
  ingredient: PrismaClient['ingredient'];
  member: PrismaClient['member'];
  newsletter: PrismaClient['newsletter'];
  post: PrismaClient['post'];
  sourcePost: PrismaClient['sourcePost'];
  workflow: PrismaClient['workflow'];
  workflowExecution: PrismaClient['workflowExecution'];
  publishApproval: PrismaClient['publishApproval'];
  postAnalytics: {
    aggregate(args: unknown): Promise<{
      _avg: {
        engagementRate: number | null;
      };
    }>;
    findMany(args: unknown): Promise<ServerPostAnalyticsRecord[]>;
  };
  subscription: {
    findFirst(args: unknown): Promise<{ id: string } | null>;
  };
  user: {
    findUnique(args: unknown): Promise<{ email: string | null } | null>;
  };
  userSubscription: {
    findFirst(args: unknown): Promise<{ id: string } | null>;
  };
}

import type { AnalyticsCollectionAuthorization } from '@api/analytics/analytics-collection-action.types';
