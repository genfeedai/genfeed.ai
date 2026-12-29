import type { AgentAutonomyMode, AgentType } from '../..';
import type { AgentVideoPreset } from '../../constants/agent-video-preset.constant';

/**
 * Why an agent does not run: it waits for credits while switched on, or was
 * switched off because its person lost its brand.
 */
export type AgentStrategyPauseReason =
  | 'brand_access_lost'
  | 'insufficient_credits';

export interface IAgentStrategy {
  id: string;
  organizationId: string;
  brandId?: string;
  userId: string;
  agentType: AgentType;
  autonomyMode: AgentAutonomyMode;
  isActive: boolean;
  label: string;
  topics: string[];
  voice?: string;
  model?: string;
  qualityTier?: 'budget' | 'balanced' | 'high_quality';
  platforms: string[];
  runFrequency: string;
  timezone: string;
  postsPerWeek?: number;
  publishingCeilingPerWeek?: number;
  readyDraftReserve?: number;
  videoPreset?: AgentVideoPreset | null;
  videosPerDay?: number;
  dailyCreditBudget: number;
  minCreditThreshold?: number;
  weeklyCreditBudget: number;
  creditsUsedToday: number;
  dailyCreditsUsed?: number;
  creditsUsedThisWeek: number;
  requiresManualReactivation?: boolean;
  /** Set by the scheduler; cleared when the agent runs again. */
  pauseReason?: AgentStrategyPauseReason | null;
  pausedAt?: string | null;
  lastRunAt?: string;
  nextRunAt?: string;
  runHistory?: IAgentStrategyRunHistoryItem[];
  dailyCreditResetAt?: string;
  consecutiveFailures: number;
  createdAt: string;
  updatedAt: string;
}

export interface ICreateAgentStrategyDto {
  postsPerWeek?: number;
  publishingCeilingPerWeek?: number;
  readyDraftReserve?: number;
  videoPreset?: AgentVideoPreset | null;
  videosPerDay?: number;
  label: string;
  agentType?: AgentType;
  autonomyMode?: AgentAutonomyMode;
  brandId?: string;
  topics?: string[];
  platforms?: string[];
  runFrequency?: string;
  dailyCreditBudget?: number;
  minCreditThreshold?: number;
  model?: string;
  qualityTier?: 'budget' | 'balanced' | 'high_quality';
  isActive?: boolean;
}

export interface IAgentStrategyPerformanceSnapshot {
  cadence?: AgentStrategyCadenceStatus;
  bestPlatformFormatPairs: Array<{
    format: string;
    platform: string;
    score: number;
  }>;
  bestPostingWindows: string[];
  clicks: number;
  costPerVisit: number | null;
  creditsSpent: number;
  ctr: number;
  generatedCount: number;
  impressions: number;
  publishedCount: number;
  sampling?: {
    limit: number;
    matchedPosts: number;
    matchedMeasurements: number;
    postsSampled: number;
    measurementsSampled: number;
    truncated: boolean;
  };
  topHooks: string[];
  topTopics: string[];
  visits: number | null;
}

export interface AgentStrategyCadenceStatus {
  weeklyTarget: number;
  publishingCeiling: number;
  draftReserve: number;
  week: number;
  readyDrafts: number;
  pendingDrafts: number;
  postingShortfall: number;
  reserveShortfall: number;
  publicationSlots: number;
  weekStart: string;
  weekEnd: string;
  truncated: boolean;
  reasons: string[];
}

export interface IAgentStrategyRunHistoryItem {
  executionId?: string;
  threadId?: string;
  startedAt: string;
  completedAt: string;
  status: string;
  creditsUsed: number;
  contentGenerated: number;
  performanceSnapshot?: IAgentStrategyPerformanceSnapshot;
}
