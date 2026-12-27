import type { WorkflowExecutionStatus } from '../..';

export interface ICostReportQuery {
  brandId?: string;
  from?: string;
  to?: string;
}

export interface ICostReportEntriesQuery extends ICostReportQuery {
  limit?: number;
  skip?: number;
}

export interface ICostReportTotals {
  byokCount: number;
  creditsUsed: number;
  generationCount: number;
  llmCount: number;
  mediaCount: number;
  providerCostMicros: number;
  providerCostUsd: number;
}

export interface ICostReportBrandTotals extends ICostReportTotals {
  brandId: string | null;
  brandLabel: string;
}

export interface ICostReportDailyTotals {
  byokCount: number;
  creditsUsed: number;
  date: string;
  generationCount: number;
  providerCostMicros: number;
  providerCostUsd: number;
}

export interface ICostReportSummary {
  byBrand: ICostReportBrandTotals[];
  daily: ICostReportDailyTotals[];
  from: string;
  to: string;
  total: ICostReportTotals;
}

export type CostReportEntryType = 'credit' | 'llm' | 'media';

export interface ICostReportEntry {
  brandId: string | null;
  brandLabel: string;
  category: string | null;
  createdAt: string;
  creditsUsed: number;
  entryType: CostReportEntryType;
  id: string;
  isByok: boolean;
  model: string | null;
  provider: string | null;
  providerCostMicros: number;
  providerCostUsd: number;
  referenceId: string | null;
}

export interface ICostReportEntries {
  docs: ICostReportEntry[];
  limit: number;
  skip: number;
  total: number;
}

/** Who or what started a run. Only `member` carries a name. */
export type CostReportRunStarter =
  | 'agent'
  | 'api'
  | 'event'
  | 'member'
  | 'schedule'
  | 'system';

/**
 * How much of a run's charge is known. `partial` has charges but may get more,
 * `pending` can still be charged, and `unknown` ended without a full record.
 */
export type CostReportRunCreditState =
  | 'final'
  | 'partial'
  | 'pending'
  | 'unknown';

export interface ICostReportWorkflowRun {
  id: string;
  createdAt: string;
  /** Null when the workflow has no name; never an internal id. */
  workflowLabel: string | null;
  brandId: string | null;
  brandLabel: string | null;
  startedBy: CostReportRunStarter;
  startedByName: string | null;
  status: WorkflowExecutionStatus;
  /** The run is paused until a person approves a step. */
  isAwaitingApproval: boolean;
  /** Null unless credits were charged or the run is known to be free. */
  credits: number | null;
  creditState: CostReportRunCreditState;
  /** Whether this caller may open the run's own page. */
  canOpen: boolean;
}

export interface ICostReportWorkflowRuns {
  docs: ICostReportWorkflowRun[];
  limit: number;
  skip: number;
  total: number;
}
