import type {
  ICredential,
  IWorkflowExecution,
} from '@genfeedai/contracts/interfaces';
import type { OverviewBootstrapPayload } from '@services/auth/auth.service';

export interface OperationalHomeSectionsProps {
  brandSlug?: string;
  orgSlug: string;
}

export type ReviewInboxItem =
  OverviewBootstrapPayload['reviewInbox']['recentItems'][number];

/** One workflow's unresolved failed runs, newest first. */
export interface FailedWorkflowGroup {
  key: string;
  label: string;
  latest: IWorkflowExecution;
  runs: IWorkflowExecution[];
}

export interface FailedWorkflowRowProps {
  group: FailedWorkflowGroup;
  /** Omitted for users who may not resolve a failed run. */
  onResolve?: (ids: string[]) => Promise<void>;
  runHref: (executionId: string) => string;
}

export interface AttentionQueueProps {
  brandSlug?: string;
  credentials: ICredential[];
  failedExecutions: IWorkflowExecution[];
  isError: boolean;
  isLoading: boolean;
  /** Omitted for users who may not resolve a failed run. */
  onResolve?: (ids: string[]) => Promise<void>;
  onRetry: () => Promise<void>;
  orgSlug: string;
  reviewInbox: OverviewBootstrapPayload['reviewInbox'];
}

export interface BrandPerformanceOverviewProps {
  brandId: string;
  brandLabel: string;
  brandSlug: string;
  /** The brand's accounts, connected or waiting to be reconnected. */
  credentials: ICredential[];
  /** False while the accounts load or could not be read. */
  isCredentialsReady: boolean;
  organizationId: string;
  orgSlug: string;
}
