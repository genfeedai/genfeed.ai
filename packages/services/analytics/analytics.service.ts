import type {
  AnalyticsMetric,
  OrganizationCategory,
  OrganizationLifecycleStatus,
  OrganizationSourceFilter,
} from '@genfeedai/contracts';
import type {
  IAccountAnalyticsList,
  IAnalytics,
  IAnalyticsPeriodOverview,
  IBrandWithStats,
  IEntityStatsTotals,
  IOrgLeaderboardItem,
  IOrganizationWithStats as IOrgWithStats,
  IPlatformComparison,
  IQueryParams,
  IViralHooksResult,
  IWinnerPost,
  IXGrowthReport,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeCollection,
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';

export type {
  IBrandWithStats,
  IOrganizationWithStats as IOrgWithStats,
  IOrgLeaderboardItem,
} from '@genfeedai/contracts/interfaces';

export interface IPaginatedOrgsResponse {
  data: IOrgWithStats[];
  /** Period totals across every matching organization, not just this page. */
  totals: IEntityStatsTotals;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface IPaginatedBrandsResponse {
  data: IBrandWithStats[];
  /** Period totals across every matching brand, not just this page. */
  totals: IEntityStatsTotals;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

interface IAnalyticsDateRange {
  startDate?: string;
  endDate?: string;
}

export interface ILeaderboardQueryParams extends IAnalyticsDateRange {
  sort?:
    | AnalyticsMetric.ENGAGEMENT
    | AnalyticsMetric.VIEWS
    | AnalyticsMetric.POSTS;
  limit?: number;
}

export interface IAdminOrgsQueryParams extends IAnalyticsDateRange {
  /** Narrows the list to one brand; omit to list every brand in scope. */
  brandId?: string;
  organizationId?: string;
  page?: number;
  limit?: number;
  /** Direction of `sort`; the API defaults to descending. */
  order?: 'asc' | 'desc';
  /** Case-insensitive name search, applied by the API before paging. */
  search?: string;
  sort?:
    | AnalyticsMetric.ENGAGEMENT
    | AnalyticsMetric.VIEWS
    | AnalyticsMetric.POSTS
    /** Generated assets created in the selected date range. */
    | 'generations';
  /** Organizations only: keep one type, as declared at onboarding. */
  type?: OrganizationCategory;
  /** Organizations only: keep owners who signed up with a work or a free address. */
  emailClass?: 'company' | 'personal';
  /** Organizations only: keep those that have (or never) generated or published. */
  usage?: 'active' | 'inactive';
  /** Organizations only: keep one lifecycle status. */
  status?: OrganizationLifecycleStatus;
  /** Organizations only: keep concierge-prepared or self-serve signups. */
  source?: OrganizationSourceFilter;
}

// Chart Data Types
export interface BrandPerformanceData {
  id: string;
  logo?: string;
  name: string;
  views: number;
  engagement: number;
  posts: number;
}

export interface PlatformBreakdownData {
  platform: string;
  value: number;
  posts?: number;
}

// Business Analytics Types (Super Admin)
interface IBusinessAnalyticsRevenue {
  today: number;
  last7d: number;
  last30d: number;
  mtd: number;
  dailySeries: Array<{ date: string; amount: number }>;
  wowGrowth: number;
}

interface IBusinessAnalyticsCredits {
  sold: number;
  consumed: number;
  dailySoldSeries: Array<{ date: string; amount: number }>;
  dailyConsumedSeries: Array<{ date: string; amount: number }>;
  wowGrowth: number;
}

interface IBusinessAnalyticsIngredients {
  today: number;
  last7d: number;
  last30d: number;
  dailySeries: Array<{ date: string; count: number }>;
  categoryBreakdown: Array<{ category: string; count: number }>;
  wowGrowth: number;
}

interface IBusinessAnalyticsLeader {
  organizationId: string;
  organizationName: string;
  amount: number;
  count?: number;
}

interface IBusinessAnalyticsProjections {
  revenueNext30d: number | null;
  creditsNext30d: number | null;
  ingredientsNext30d: number | null;
  isEstimate: boolean;
  insufficientData: boolean;
}

interface IBusinessAnalyticsComparisons {
  cashInVsUsageValue: { cashIn: number; usageValue: number };
  soldVsConsumed: { sold: number; consumed: number };
  outstandingPrepaid: number;
}

export interface IBusinessAnalytics {
  revenue: IBusinessAnalyticsRevenue;
  credits: IBusinessAnalyticsCredits;
  ingredients: IBusinessAnalyticsIngredients;
  leaders: {
    byRevenue: IBusinessAnalyticsLeader[];
    byCredits: IBusinessAnalyticsLeader[];
    byIngredients: IBusinessAnalyticsLeader[];
  };
  projections: IBusinessAnalyticsProjections;
  comparisons: IBusinessAnalyticsComparisons;
}

export interface DailyBriefData {
  isEnabled: boolean;
  localTime: string;
  timezone: string | null;
  brief: { hit: string; flop: string; nextPost: string } | null;
}
export class AnalyticsService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/analytics`, token);
  }

  public static forOrganization(token: string, organizationId: string) {
    const client = new AnalyticsService(token);
    client.bindRequestOrganization(organizationId);
    return client;
  }
  async dailyBrief(brandId: string, signal?: AbortSignal) {
    const response = await this.instance.get<JsonApiResponseDocument>(
      'daily-brief',
      { params: { brandId }, signal },
    );
    return deserializeResource<DailyBriefData>(response.data);
  }
  async saveDailyBrief(body: {
    brandId: string;
    isEnabled: boolean;
    localTime: string;
    timezone: string;
  }) {
    await this.instance.patch('daily-brief', body);
  }
  public static getInstance(token: string): AnalyticsService {
    return HTTPBaseService.getBaseServiceInstance(
      AnalyticsService,
      token,
    ) as AnalyticsService;
  }

  public async findAll(query?: IQueryParams): Promise<IAnalytics> {
    return await this.instance
      .get<JsonApiResponseDocument>('', { params: query })
      .then((res) => deserializeResource<IAnalytics>(res.data));
  }

  public async exportData(
    format: 'csv' | 'xlsx',
    fields: string[],
    query?: IQueryParams,
  ): Promise<ArrayBuffer> {
    const params = {
      fields: fields.join(','),
      format,
      ...query,
    };
    return await this.instance
      .get<ArrayBuffer>('export', { params, responseType: 'arraybuffer' })
      .then((res) => res.data);
  }

  public async getOverview(
    query?: IQueryParams,
  ): Promise<IAnalyticsPeriodOverview> {
    return await this.instance
      .get<JsonApiResponseDocument>('overview', { params: query })
      .then((res) => deserializeResource<IAnalyticsPeriodOverview>(res.data));
  }

  public async getTopContent(query?: IQueryParams): Promise<unknown[]> {
    return await this.instance
      .get<JsonApiResponseDocument>('top', { params: query })
      .then((res) => deserializeCollection<unknown>(res.data));
  }

  /** #5502 posts that beat their account baseline on any signal, with evidence. */
  public async getWinners(query?: IQueryParams): Promise<IWinnerPost[]> {
    return await this.instance
      .get<JsonApiResponseDocument>('winners', { params: query })
      .then((res) => deserializeCollection<IWinnerPost>(res.data));
  }

  public async getPlatformComparison(
    query?: IQueryParams,
  ): Promise<IPlatformComparison[]> {
    return await this.instance
      .get<JsonApiResponseDocument>('platforms', { params: query })
      .then((res) => deserializeCollection<IPlatformComparison>(res.data));
  }

  public async getTimeSeries(query?: IQueryParams): Promise<unknown> {
    return await this.instance
      .get<JsonApiResponseDocument>('timeseries', { params: query })
      .then((res) => deserializeResource<unknown>(res.data));
  }

  public async getAccountAnalytics(
    query?: IQueryParams,
  ): Promise<IAccountAnalyticsList> {
    return await this.instance
      .get<JsonApiResponseDocument>('accounts', { params: query })
      .then((res) => deserializeResource<IAccountAnalyticsList>(res.data));
  }

  public async getTopAccounts(query?: IQueryParams): Promise<unknown> {
    return await this.instance
      .get<JsonApiResponseDocument>('accounts/top', { params: query })
      .then((res) => deserializeResource<unknown>(res.data));
  }

  public async getAccountAnalyticsDetail(
    credentialId: string,
    query?: IQueryParams,
  ): Promise<unknown> {
    return await this.instance
      .get<JsonApiResponseDocument>(`accounts/${credentialId}`, {
        params: query,
      })
      .then((res) => deserializeResource<unknown>(res.data));
  }

  public async getXGrowthReport(
    credentialId: string,
    query: IQueryParams,
  ): Promise<IXGrowthReport> {
    return await this.instance
      .get<JsonApiResponseDocument>(
        `accounts/${credentialId}/x-growth-report`,
        {
          params: query,
        },
      )
      .then((res) => deserializeResource<IXGrowthReport>(res.data));
  }

  public async getFleetEvaluationPolicy(
    query?: IQueryParams,
  ): Promise<unknown> {
    return await this.instance
      .get<JsonApiResponseDocument>('fleet-evaluation-policy', {
        params: query,
      })
      .then((res) => deserializeResource<unknown>(res.data));
  }

  public async saveFleetEvaluationPolicy(
    body: Record<string, unknown>,
    query?: IQueryParams,
  ): Promise<unknown> {
    return await this.instance
      .patch<JsonApiResponseDocument>('fleet-evaluation-policy', body, {
        params: query,
      })
      .then((res) => deserializeResource<unknown>(res.data));
  }

  public async getGrowthTrends(query?: IQueryParams): Promise<unknown> {
    return await this.instance
      .get<JsonApiResponseDocument>('growth', { params: query })
      .then((res) => deserializeResource<unknown>(res.data));
  }

  public async getEngagement(query?: IQueryParams): Promise<unknown> {
    return await this.instance
      .get<JsonApiResponseDocument>('engagement', { params: query })
      .then((res) => deserializeResource<unknown>(res.data));
  }

  public async getViralHooks(query?: IQueryParams): Promise<IViralHooksResult> {
    return await this.instance
      .get<JsonApiResponseDocument>('hooks', { params: query })
      .then((res) => deserializeResource<IViralHooksResult>(res.data));
  }

  // ============================================
  // Admin Analytics Methods (Super Admin Only)
  // ============================================

  /**
   * Get organization leaderboard - top performing orgs
   * @requires Super Admin
   */
  public async getOrganizationsLeaderboard(
    params?: ILeaderboardQueryParams,
  ): Promise<IOrgLeaderboardItem[]> {
    return await this.instance
      .get<JsonApiResponseDocument>('organizations/leaderboard', { params })
      .then((res) => deserializeCollection<IOrgLeaderboardItem>(res.data));
  }

  /**
   * Get brands leaderboard - scoped to organization for non-superadmins
   */
  public async getBrandsLeaderboard(
    params?: ILeaderboardQueryParams,
  ): Promise<IBrandWithStats[]> {
    return await this.instance
      .get<JsonApiResponseDocument>('brands/leaderboard', { params })
      .then((res) => deserializeCollection<IBrandWithStats>(res.data));
  }

  /**
   * Get all organizations with analytics stats (paginated)
   * @requires Super Admin
   */
  public async getOrganizationsWithStats(
    params?: IAdminOrgsQueryParams,
    signal?: AbortSignal,
  ): Promise<IPaginatedOrgsResponse> {
    return await this.instance
      .get<JsonApiResponseDocument>('organizations', { params, signal })
      .then((res) => deserializeResource<IPaginatedOrgsResponse>(res.data));
  }

  /**
   * Get all brands with analytics stats (paginated)
   * Organization-scoped for non-superadmins
   */
  public async getBrandsWithStats(
    params?: IAdminOrgsQueryParams,
    signal?: AbortSignal,
  ): Promise<IPaginatedBrandsResponse> {
    return await this.instance
      .get<JsonApiResponseDocument>('brands', { params, signal })
      .then((res) => deserializeResource<IPaginatedBrandsResponse>(res.data));
  }

  /**
   * Get business analytics dashboard data
   * @requires Super Admin
   */
  public async getBusinessAnalytics(): Promise<IBusinessAnalytics> {
    return await this.instance
      .get<JsonApiResponseDocument>('business')
      .then((res) => deserializeResource<IBusinessAnalytics>(res.data));
  }
}
