import type { ReviewRejectionReason } from '../..';
import type { IBaseEntity } from '../core/base.interface';
import type { IExpertPositioningScore } from './expert-positioning.interface';

export type HarnessProfileScope = 'brand' | 'channel' | 'company' | 'founder';
export type HarnessProfileStatus = 'active' | 'draft';

export interface IHarnessProfileThesis {
  beliefs?: string[];
  enemies?: string[];
  offers?: string[];
  proofPoints?: string[];
  /** Expert Path: the Epiphany Bridge origin story. */
  originStory?: string[];
  /** Expert Path: the one belief everything ladders to. */
  bigDomino?: string[];
  /** Expert Path: the new mechanism framed against the old way. */
  newOpportunity?: string[];
  /** Expert Path: the transformation the expert delivers. */
  transformation?: string[];
  /** Expert Path: who the expert is explicitly not for. */
  notFor?: string[];
}

export interface IHarnessProfileVoice {
  tone?: string;
  style?: string;
  stance?: string;
  aggression?: string;
  sarcasm?: string;
  vocabulary?: string[];
  bannedPhrases?: string[];
}

export interface IHarnessProfileStructure {
  shortFormSkeleton?: string[];
  longFormSkeleton?: string[];
  lineRules?: string[];
  transitions?: string[];
  endings?: string[];
}

/**
 * Directives and criteria a brand's rules add on their own line. Each list
 * reaches the brief unchanged under the list of the same kind.
 */
export interface IHarnessProfileRules {
  evaluationCriteria?: string[];
  styleDirectives?: string[];
  systemDirectives?: string[];
}

/** A rule that applies only to content for the platforms it names. */
export interface IHarnessPlatformRule {
  platforms: string[];
  text: string;
}

/**
 * The rules limited to some platforms, by the list they belong to. A rule
 * that applies everywhere stays in `guardrails`, `structure.lineRules` or
 * `voice.bannedPhrases`, so a line is in one of the two places, never both.
 */
export interface IHarnessProfilePlatformRules {
  bannedPhrases?: IHarnessPlatformRule[];
  guardrails?: IHarnessPlatformRule[];
  lineRules?: IHarnessPlatformRule[];
}

export interface IHarnessProfileExamples {
  good?: string[];
  avoid?: string[];
}

/**
 * Audit trail for anti-examples appended automatically from human review
 * decisions (rejected / request_changes on generated content). Tracked
 * separately from `examples.avoid` (which stays a flat string list so the
 * settings UI keeps editing it as plain text) so the cap/eviction logic in
 * `HarnessReviewFeedbackService` can tell auto-added entries apart from
 * operator/seed-curated ones and never evict the latter.
 */
export interface IHarnessAvoidFeedbackEntry {
  /** Excerpted, length-capped copy of the rejected content. */
  content: string;
  /** Reviewer-supplied rejection feedback, when present. */
  reason?: string;
  /** The reason picked when the draft was refused; the next drafts learn from it. */
  rejectionReason?: ReviewRejectionReason;
  /** `${sourceType}:${sourceId}` stamp of the review decision, for audit + dedupe. */
  source: string;
  /** ISO timestamp the entry was recorded. */
  addedAt: string;
  /** True for entries appended by the review-feedback pipeline (evictable). */
  isAutoAdded: boolean;
}

/**
 * A better brand rule Genfeed suggests after several drafts were refused for
 * the same reason. Nothing changes until a person accepts it.
 */
export interface IHarnessRuleRewrite {
  /** Names this suggestion, so a decision cannot land on a newer one. */
  id: string;
  /** The reason the refused drafts share. */
  rejectionReason: ReviewRejectionReason;
  refusalCount: number;
  /** The saved rule the new one replaces, or null when it only adds one. */
  replacesRule: string | null;
  rule: string;
}

/**
 * Audit trail for positive examples appended from drafts a person approved
 * without editing. Tracked apart from performance winners and from
 * operator-curated `examples.good` so the cap only evicts these.
 */
export interface IHarnessGoodFeedbackEntry {
  /** Excerpted, length-capped copy of the approved draft. */
  content: string;
  /** `${sourceType}:${sourceId}` stamp of the review decision, for audit + dedupe. */
  source: string;
  /** ISO timestamp the entry was recorded. */
  addedAt: string;
}

export interface IHarnessProfile extends IBaseEntity {
  organization?: string;
  organizationId?: string;
  createdBy?: string;
  createdById?: string;
  brandId?: string;
  profileType: 'harness';
  label: string;
  description?: string;
  scope: HarnessProfileScope;
  status: HarnessProfileStatus;
  isDefault: boolean;
  platformRules?: IHarnessProfilePlatformRules;
  handles: Record<string, string>;
  audience: string[];
  thesis: IHarnessProfileThesis;
  voice: IHarnessProfileVoice;
  structure: IHarnessProfileStructure;
  examples: IHarnessProfileExamples;
  /** Style, system and evaluation lines beyond the voice and thesis fields. */
  rules?: IHarnessProfileRules;
  /** Auto-added anti-example audit trail. See `IHarnessAvoidFeedbackEntry`. */
  avoidFeedback?: IHarnessAvoidFeedbackEntry[];
  /** Approved-draft positive example audit trail. See `IHarnessGoodFeedbackEntry`. */
  goodFeedback?: IHarnessGoodFeedbackEntry[];
  guardrails: string[];
  metadata?: Record<string, unknown>;
  /** Server-computed Expert Path positioning scorecard. Read-only for clients. */
  positioning?: IExpertPositioningScore;
  /** Number of the revision the profile is currently at. Increases with every change. */
  currentVersion?: number;
}

/** What produced a change to the harness profile. Matches the stored revision source. */
export type HarnessProfileRevisionSource =
  | 'EXPERT_PATH'
  | 'MIGRATION'
  | 'REVIEW_FEEDBACK'
  | 'ROLLBACK'
  | 'RULE_PROPOSAL'
  | 'SEED'
  | 'USER_EDIT'
  | 'WINNER_PROMOTION';

/** One immutable step in a harness profile's history. */
export interface IHarnessProfileRevision extends IBaseEntity {
  organization?: string;
  organizationId?: string;
  brandId: string;
  harnessProfileId: string;
  version: number;
  source: HarnessProfileRevisionSource;
  /** The user who made the change; empty for system changes. */
  actorUserId?: string;
  /** Names the system actor when there is no user, e.g. the workflow. */
  actorLabel?: string;
  /** Set on a rollback: the revision whose content was restored. */
  rolledBackToVersion?: number;
  /** The full profile as it stood after this change. */
  snapshot: Record<string, unknown>;
}

export type ICreateHarnessProfilePayload = Partial<IHarnessProfile> & {
  brandId: string;
  label: string;
};
