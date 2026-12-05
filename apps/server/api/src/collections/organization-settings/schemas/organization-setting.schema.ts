import type { AgentAutonomyMode } from '@genfeedai/contracts';
import type { PublishingQuotaTier } from '@genfeedai/contracts/constants';
import type { HeyGenAvatarRef } from '@genfeedai/contracts/interfaces';
import type { OrganizationSetting as PrismaOrganizationSetting } from '@genfeedai/prisma';

export interface AgentPolicyCreditGovernance {
  agentDailyCreditCap?: number | null;
  brandDailyCreditCap?: number | null;
  useOrganizationPool?: boolean;
  [key: string]: unknown;
}

export interface AgentPolicyConfig {
  allowAdvancedOverrides?: boolean;
  autonomyDefault?: AgentAutonomyMode | string;
  creditGovernance?: AgentPolicyCreditGovernance;
  generationModelOverride?: string | null;
  qualityTierDefault?: 'budget' | 'balanced' | 'high_quality';
  reviewModelOverride?: string | null;
  thinkingModelOverride?: string | null;
  [key: string]: unknown;
}

export interface OrganizationSettingDocument
  extends Omit<
    PrismaOrganizationSetting,
    'agentPolicy' | 'defaultVoiceRef' | 'defaultAvatarRef'
  > {
  agentPolicy?: AgentPolicyConfig;
  defaultAvatarRef?: HeyGenAvatarRef | null;
  defaultAvatarIngredientId: string | null;
  defaultAvatarPhotoUrl: string | null;
  defaultModel: string | null;
  defaultVoiceId: string | null;
  defaultVoiceRef?: PrismaOrganizationSetting['defaultVoiceRef'];
  readonly hasOrganizationBilling?: boolean;
  /** Read-only fresh paid eligibility; null means the grant could not be verified. */
  readonly hasPaidModuleSubscription?: boolean | null;
  /** Read-only: the org has paid for a credit pack; null when unverified. */
  readonly hasPurchasedCredits?: boolean | null;
  /** Read-only: sets how high the daily publishing caps can go; null when unverified. */
  readonly publishingQuotaTier?: PublishingQuotaTier | null;
  /**
   * Read-only, client reads only: ids of the models the organization can use,
   * computed from the catalog and its overrides. Never stored.
   */
  readonly enabledModelIds?: string[];
  [key: string]: unknown;
}

export type OrganizationSetting = OrganizationSettingDocument;

export const AGENT_POLICY_QUALITY_TIERS = [
  'budget',
  'balanced',
  'high_quality',
] as const;

export type AgentPolicyQualityTier =
  (typeof AGENT_POLICY_QUALITY_TIERS)[number];
