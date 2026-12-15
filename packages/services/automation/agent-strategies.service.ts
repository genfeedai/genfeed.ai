import {
  type AgentVideoPreset,
  API_ENDPOINTS,
} from '@genfeedai/contracts/constants';
import type {
  AgentStrategyPauseReason,
  IAgentStrategyPerformanceSnapshot,
  IAgentStrategyRunHistoryItem,
  IBrand,
  IPaginatedResponse,
} from '@genfeedai/contracts/interfaces';
import { BaseService } from '@services/core/base.service';
import {
  deserializeCollection,
  type JsonApiResponseDocument,
} from '@services/core/json-api';
import { toPaginatedResponse } from '@services/core/paginated-response';

interface AgentStrategyBudgetCap {
  creditBudget: number;
  key: string;
}

export interface AgentStrategyOpportunitySources {
  evergreenCadenceEnabled: boolean;
  eventTriggersEnabled: boolean;
  trendWatchersEnabled: boolean;
}

export interface AgentStrategyBudgetPolicy {
  maxRetriesPerOpportunity: number;
  monthlyCreditBudget: number;
  perFormatCaps: AgentStrategyBudgetCap[];
  perPlatformCaps: AgentStrategyBudgetCap[];
  reserveTrendBudget: number;
}

export interface AgentStrategyPublishPolicy {
  autoPublishAfterApprovals?: number;
  reviewTimeoutHours?: number;
  platformStates?: Record<
    string,
    {
      approvalStreak: number;
      autoPublishEnabled: boolean;
      lastDecisionKey?: string;
    }
  >;
  autoPublishEnabled: boolean;
  minImageScore: number;
  minPostScore: number;
}

export interface AgentStrategyReportingPolicy {
  dailyDigestEnabled: boolean;
  reportRecipientUserIds: string[];
  weeklySummaryEnabled: boolean;
}

export interface AgentStrategyRankingPolicy {
  costEfficiencyWeight: number;
  expectedTrafficWeight: number;
  freshnessWeight: number;
  historicalConfidenceWeight: number;
  relevanceWeight: number;
}

export interface RunAgentStrategyWorkflowInput {
  cta?: string;
  inputs?: Record<string, unknown>;
  prompt?: string;
  referenceImage?: string;
  topic?: string;
  workflowId?: string;
}

export interface AgentStrategyWorkflowInputPreview {
  defaultValue: unknown;
  description: string | null;
  filledValue: unknown;
  key: string;
  label: string;
  required: boolean;
  source: 'default' | 'override' | 'strategy' | 'unfilled';
  type: string;
}

export interface AgentStrategyWorkflowBinding {
  inputs: AgentStrategyWorkflowInputPreview[];
  missingRequiredKeys: string[];
  preferredWorkflowId: string | null;
  preferredWorkflowTemplateId: string | null;
  templateDescription: string | null;
  workflowId: string | null;
  workflowLabel: string | null;
}

export interface AgentStrategyWorkflowRunResult {
  executionId: string;
  filledInputs: Record<string, unknown>;
  missingRequiredKeys: string[];
  status: string;
  workflowId: string;
  workflowLabel: string | null;
}

export interface CreateAgentStrategyInput {
  agentType?: string;
  autonomyMode?: string;
  autoPublishConfidenceThreshold?: number;
  brandId?: string;
  budgetPolicy?: Partial<AgentStrategyBudgetPolicy>;
  dailyCreditBudget?: number;
  displayRole?: string;
  goalProfile?: 'reach_traffic';
  goalId?: string;
  isActive?: boolean;
  isEnabled?: boolean;
  label: string;
  minCreditThreshold?: number;
  model?: string;
  opportunitySources?: Partial<AgentStrategyOpportunitySources>;
  platforms?: string[];
  skillSlugs?: string[];
  preferredWorkflowId?: string;
  preferredWorkflowTemplateId?: string;
  workflowInputOverrides?: Array<{
    key: string;
    value: string | number | boolean;
  }>;
  postsPerWeek?: number;
  publishingCeilingPerWeek?: number;
  readyDraftReserve?: number;
  videoPreset?: AgentVideoPreset | null;
  videosPerDay?: number;
  publishPolicy?: Partial<AgentStrategyPublishPolicy>;
  qualityTier?: 'budget' | 'balanced' | 'high_quality';
  rankingPolicy?: Partial<AgentStrategyRankingPolicy>;
  reportingPolicy?: Partial<AgentStrategyReportingPolicy>;
  reportsToLabel?: string;
  runFrequency?: string;
  teamGroup?: string;
  topics?: string[];
  voice?: string;
  weeklyCreditBudget?: number;
}

export interface AgentStrategyOpportunity {
  decisionReason?: string;
  estimatedCreditCost: number;
  expectedTrafficScore: number;
  expiresAt?: string;
  formatCandidates: string[];
  id: string;
  platformCandidates: string[];
  priorityScore: number;
  relevanceScore: number;
  sourceRef?: string;
  sourceType: 'event' | 'evergreen' | 'trend';
  status:
    | 'approved'
    | 'discarded'
    | 'expired'
    | 'generating'
    | 'held'
    | 'published'
    | 'queued'
    | 'revising';
  topic: string;
}

export type AgentStrategyPerformanceSnapshot =
  IAgentStrategyPerformanceSnapshot;

export interface AgentStrategyReport {
  summary?: string;
  metadata?: { measurementBasis?: string; [key: string]: unknown };
  allocationChanges: string[];
  bestPlatformFormatPairs: AgentStrategyPerformanceSnapshot['bestPlatformFormatPairs'];
  bestPostingWindows: string[];
  clicks: number;
  costPerVisit: number | null;
  creditsSpent: number;
  ctr: number;
  generatedCount: number;
  id: string;
  impressions: number;
  periodEnd: string;
  periodStart: string;
  publishedCount: number;
  reportType: 'daily' | 'weekly';
  topHooks: string[];
  topTopics: string[];
  visits: number | null;
}

export class AgentStrategy {
  runHistory?: IAgentStrategyRunHistoryItem[];
  id!: string;
  organizationId!: string;
  brand?: Pick<IBrand, 'id' | 'label' | 'slug'>;
  brandId?: string;
  userId!: string;
  agentType!: string;
  autonomyMode!: string;
  isActive!: boolean;
  isEnabled!: boolean;
  label!: string;
  displayRole?: string;
  teamGroup?: string;
  reportsToLabel?: string;
  goalProfile!: 'reach_traffic';
  goalId?: string;
  topics!: string[];
  voice?: string;
  model?: string;
  platforms!: string[];
  skillSlugs!: string[];
  preferredWorkflowId?: string;
  preferredWorkflowTemplateId?: string;
  workflowInputOverrides?: Array<{
    key: string;
    value: string | number | boolean;
  }>;
  postsPerWeek!: number;
  publishingCeilingPerWeek?: number;
  readyDraftReserve?: number;
  videoPreset?: AgentVideoPreset | null;
  videosPerDay?: number;
  runFrequency!: string;
  timezone!: string;
  dailyCreditBudget!: number;
  minCreditThreshold!: number;
  weeklyCreditBudget!: number;
  budgetPolicy!: AgentStrategyBudgetPolicy;
  opportunitySources!: AgentStrategyOpportunitySources;
  publishPolicy!: AgentStrategyPublishPolicy;
  reportingPolicy!: AgentStrategyReportingPolicy;
  rankingPolicy!: AgentStrategyRankingPolicy;
  creditsUsedToday!: number;
  dailyCreditsUsed!: number;
  creditsUsedThisWeek!: number;
  monthToDateCreditsUsed!: number;
  expectedSpendToDate!: number;
  reserveTrendBudgetRemaining!: number;
  autoPublishConfidenceThreshold!: number;
  requiresManualReactivation!: boolean;
  pauseReason?: AgentStrategyPauseReason | null;
  pausedAt?: string | null;
  lastRunAt?: string;
  nextRunAt?: string;
  dailyCreditResetAt?: string;
  monthlyResetAt?: string;
  consecutiveFailures!: number;
  createdAt!: string;
  updatedAt!: string;

  constructor(partial: Partial<AgentStrategy>) {
    Object.assign(this, partial);
  }
}

export class AgentStrategiesService extends BaseService<
  AgentStrategy,
  CreateAgentStrategyInput,
  Partial<CreateAgentStrategyInput>
> {
  constructor(token: string) {
    super(API_ENDPOINTS.AGENT_STRATEGIES, token, AgentStrategy);
  }

  public static getInstance(token: string): AgentStrategiesService {
    return BaseService.getDataServiceInstance(AgentStrategiesService, token);
  }

  /**
   * With `page`, returns the rows from that single server page. Without it,
   * returns every strategy across all pages
   * so pickers and dashboards never silently stop at the API default of 10.
   */
  async list(params?: {
    agentType?: string;
    brandId?: string;
    isActive?: boolean;
    limit?: number;
    page?: number;
  }): Promise<AgentStrategy[]> {
    const query = (params ?? {}) as Record<string, unknown>;
    return params?.page ? this.findAll(query) : this.findAllPages(query);
  }

  async getById(id: string): Promise<AgentStrategy> {
    return this.findOne(id);
  }

  async create(data: CreateAgentStrategyInput): Promise<AgentStrategy> {
    return this.post(data);
  }

  async update(
    id: string,
    data: Partial<CreateAgentStrategyInput>,
  ): Promise<AgentStrategy> {
    return this.patch(id, data);
  }

  async setActive(id: string, isActive: boolean): Promise<AgentStrategy> {
    return this.update(id, { isActive });
  }

  async runNow(id: string): Promise<{ message: string }> {
    const response = await this.instance.post<{ message: string }>(
      `/${id}/run-now`,
    );
    return response.data;
  }

  async getWorkflowBinding(id: string): Promise<AgentStrategyWorkflowBinding> {
    const response = await this.instance.get<AgentStrategyWorkflowBinding>(
      `/${id}/workflow-binding`,
    );
    return response.data;
  }

  async runWorkflow(
    id: string,
    body: RunAgentStrategyWorkflowInput = {},
  ): Promise<AgentStrategyWorkflowRunResult> {
    const response = await this.instance.post<AgentStrategyWorkflowRunResult>(
      `/${id}/run-workflow`,
      body,
    );
    return response.data;
  }

  async planNow(id: string): Promise<{ message: string }> {
    const response = await this.instance.post<{ message: string }>(
      `/${id}/plan-now`,
    );
    return response.data;
  }

  /**
   * One server page of the strategy's open opportunities, highest priority
   * first, with the pagination metadata from the same response.
   */
  async listOpportunities(
    id: string,
    query: { limit?: number; page?: number } = {},
    signal?: AbortSignal,
  ): Promise<IPaginatedResponse<AgentStrategyOpportunity>> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `/${id}/opportunities`,
      { params: query, signal },
    );
    return toPaginatedResponse(
      deserializeCollection<AgentStrategyOpportunity>(response.data),
      response.data,
    );
  }

  /** The newest page of the strategy's report history (20 by default). */
  async listReports(
    id: string,
    query: { limit?: number; page?: number } = {},
  ): Promise<AgentStrategyReport[]> {
    const response = await this.instance.get<{ data: AgentStrategyReport[] }>(
      `/${id}/reports`,
      { params: query },
    );
    return response.data.data;
  }

  async getPerformanceSnapshot(
    id: string,
  ): Promise<AgentStrategyPerformanceSnapshot> {
    const response = await this.instance.get<AgentStrategyPerformanceSnapshot>(
      `/${id}/performance-snapshot`,
    );
    return response.data;
  }

  async reportNow(id: string): Promise<AgentStrategyReport> {
    const response = await this.instance.post<AgentStrategyReport>(
      `/${id}/report-now`,
    );
    return response.data;
  }
}
