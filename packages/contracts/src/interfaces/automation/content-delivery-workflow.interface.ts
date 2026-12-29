import type { ActionOriginContext, DistributionPlatform } from '../..';

export interface TurboRunWorkflowInput {
  actionContext?: ActionOriginContext;
  turboRunId: string;
  isResume?: boolean;
  organizationId: string;
  runId?: string;
  threadId?: string;
  userId: string;
}

export interface InsightGenerationWorkflowInput {
  /** Set when an outside caller queued the run, so it leaves YouTube out. */
  isYoutubeExcluded?: true;
  limit: number;
  organizationId: string;
}

export interface KnowledgeWorkflowInitiatingActor {
  organizationId: string;
  userId: string;
  isApiKey: boolean;
  scopes: string[];
  apiKeyId?: string;
}

/** One canonical Knowledge source version to extract, chunk and embed. */
export interface KnowledgeSourceIngestWorkflowInput {
  initiatingActor?: KnowledgeWorkflowInitiatingActor;
  organizationId: string;
  sourceId: string;
  versionId: string;
}

export interface KnowledgeSourceBackfillWorkflowInput {
  initiatingActor?: KnowledgeWorkflowInitiatingActor;
  organizationId: string;
}

export interface SignupPrefillWorkflowInput {
  brandDomain?: string;
  brandId: string;
  brandName?: string;
  email?: string;
  organizationId: string;
  userId: string;
}

export interface EmailDigestWorkflowInput {
  brandId: string;
  endDate?: string;
  /** Set when an outside caller asked for the digest: YouTube stays out. */
  isYoutubeExcluded?: boolean;
  organizationId: string;
  recipientEmails?: string[];
  startDate?: string;
  userId?: string;
}

export type LifecycleEmailSequence =
  | 'welcome'
  | 'activation-nudge'
  | 'abandoned-checkout'
  | 'win-back';

export type LifecycleEmailStep =
  | 'setup-reminder'
  | 'first-generation'
  | 'welcome-day-0'
  | 'welcome-day-2'
  | 'welcome-day-7'
  | 'activation-nudge'
  | 'checkout-recovery'
  | 'win-back';

export interface LifecycleEmailWorkflowInput {
  checkoutSessionId?: string;
  organizationId?: string;
  sequence: LifecycleEmailSequence;
  step: LifecycleEmailStep;
  subscriptionId?: string;
  triggerKey: string;
  userId: string;
}

export interface TelegramDistributionWorkflowInput {
  distributionId: string;
  organizationId: string;
  platform: DistributionPlatform;
}
