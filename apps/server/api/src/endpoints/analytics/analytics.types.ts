/**
 * Shared types for the analytics endpoint services.
 *
 * Colocated here instead of packages/contracts/src/interfaces to avoid touching shared
 * barrel exports while other agents are concurrently editing the workspace.
 */

import type { IEntityAnalyticsStats } from '@genfeedai/contracts/interfaces';

/** Stable projection serialized by GET /analytics. */
export interface AnalyticsAdminSummary {
  activeBots: number;
  activeWorkflows: number;
  monthlyGrowth: number;
  pendingPosts: number;
  recentActivities: number;
  totalBrands: number;
  totalCredentialsConnected: number;
  totalCredits: number;
  totalImages: number;
  totalModels: number;
  totalOrganizations: number;
  totalPosts: number;
  totalSubscriptions: number;
  totalUsers: number;
  totalVideos: number;
  totalViews: number;
  viewsGrowth: number;
}

/** Parsed date range covering both current and previous periods */
export interface DateRange {
  startDate: Date;
  endDate: Date;
  previousStartDate: Date;
  previousEndDate: Date;
}

/**
 * Organization document with aggregated fields.
 *
 * No `logo` — the Prisma `Organization` model has no logo column. The old
 * `logo: { cdnUrl }` relation was Mongo-era and permanently `undefined` at
 * runtime; `authProviderLogoUrl` is the column Better Auth actually populates.
 */
export interface OrganizationDoc {
  id: string;
  name?: string;
  label?: string;
  authProviderLogoUrl?: string | null;
  /** The owning user (`organizations.userId`). */
  userId?: string | null;
  slug?: string;
  category?: string | null;
  accountType?: string | null;
  isDeleted?: boolean;
  createdAt?: Date;
}

/**
 * Brand document with aggregated fields.
 *
 * No `logo` — brand logos are `Asset` rows resolved through
 * `BrandsService.resolveBrandLogoUrls`, not a column on `Brand`.
 *
 * No `org` either. The Mongo-era populated relation is never populated
 * (`BrandsService` passes `undefined` for `BaseService`'s populate argument)
 * and the Prisma relation is named `organization`, not `org`. The owning
 * organization is reached through the `organizationId` scalar FK — see
 * `EntityLeaderboardService.resolveOrganizationNames`.
 */
export interface BrandDoc {
  id: string;
  name?: string;
  label?: string;
  organizationId?: string;
  isDeleted?: boolean;
  createdAt?: Date;
}

/**
 * Brand display values resolved in batched page-level reads and injected into
 * the brand projection, so a page of rows costs one query per value instead of
 * one per row.
 */
export interface ResolvedBrandDisplay {
  logoUrl?: string;
  organizationName?: string;
}

/** Raw row from $queryRaw analytics aggregation */
export interface AnalyticsAggRow {
  entity_id: string;
  avg_engagement_rate: number;
  total_views: bigint;
  total_likes: bigint;
  total_comments: bigint;
  total_shares: bigint;
  total_saves: bigint;
  platforms?: string[];
}

/** Raw row from $queryRaw previous-engagement aggregation */
export interface EngagementAggRow {
  entity_id: string;
  total_engagement: bigint;
}

/** Raw row from $queryRaw published-post count aggregation */
export interface PostCountRow {
  entity_id: string;
  total_posts: bigint;
}

/** A count per entity, for lifetime totals that are not tied to a date range. */
export interface EntityCountRow {
  entity_id: string;
  total: bigint;
}

/** One ranked entity id from the database-side leaderboard ranking query */
export interface EntityRankRow {
  entity_id: string;
}

/** One entity paired with its current + previous period stats */
export interface EntityStatsRow<TEntity> {
  entity: TEntity;
  stats: IEntityAnalyticsStats;
  prevEngagement: number;
}

export interface PaginationSlice<TItem> {
  data: TItem[];
  pagination: {
    limit: number;
    page: number;
    total: number;
    totalPages: number;
  };
}

export interface ExportPostData {
  id: string;
  label: string;
  description?: string;
  status: string;
  scheduledDate?: Date;
  publicationDate?: Date;
  tags?: string[];
  publishedAt?: Date;
  platform?: string | null;
  credential?: { platform: string } | null;
  isRepeat?: boolean;
  repeatFrequency?: string;
  repeatInterval?: number;
  repeatCount?: number;
  maxRepeats?: number;
  createdAt: Date;
  updatedAt: Date;
  metadata?: {
    label?: string;
    description?: string;
    extension?: string;
    model?: string;
    style?: string;
  };
  organizationId: string;
  brandId: string;
}

export interface ProcessedExportData {
  id: string;
  title: string;
  description?: string;
  status: string;
  platform: string;
  scheduledDate?: Date;
  publicationDate?: Date;
  views?: number;
  likes?: number;
  comments?: number;
  tags: string;
  videoLabel: string;
  videoDescription: string;
  extension: string;
  model: string;
  style: string;
  isRepeat?: boolean;
  repeatFrequency: string;
  repeatInterval: number;
  repeatCount: number;
  maxRepeats: number;
  createdAt: Date;
  updatedAt: Date;
}

export const ANALYTICS_EXPORT_FIELDS = new Set<string>([
  'comments',
  'createdAt',
  'description',
  'extension',
  'id',
  'isRepeat',
  'likes',
  'maxRepeats',
  'model',
  'platform',
  'publicationDate',
  'repeatCount',
  'repeatFrequency',
  'repeatInterval',
  'scheduledDate',
  'status',
  'style',
  'tags',
  'title',
  'updatedAt',
  'videoDescription',
  'videoLabel',
  'views',
] satisfies readonly (keyof ProcessedExportData)[]);

export interface ExportRowData {
  [key: string]: string | number | Date | boolean | undefined;
}
