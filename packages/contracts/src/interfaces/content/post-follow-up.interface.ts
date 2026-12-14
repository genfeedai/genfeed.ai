import type {
  PostFollowUpAction,
  PostFollowUpDelivery,
  PostFollowUpMissedTimePolicy,
  PostFollowUpStatus,
  PostFollowUpSupport,
} from '../../api-types/contracts/post-follow-up.contract';
import type { IBaseEntity } from '../core/base.interface';

export interface IPostFollowUp extends IBaseEntity {
  action: PostFollowUpAction;
  /** True once the person approved exactly what is stored now. */
  approvalCurrent: boolean;
  approvedAt?: string | null;
  attempts: number;
  brandId: string;
  commentary: string;
  delayMinutes?: number | null;
  /** How it is delivered at its time, and what the provider may do about it. */
  delivery: PostFollowUpDelivery;
  destinationBrandId: string;
  destinationCredentialId: string;
  /** When it is due; null while a delay waits for the source to publish. */
  dueAt?: string | null;
  externalId?: string | null;
  failureCode?: string | null;
  failureMessage?: string | null;
  heldReason?: string | null;
  missedTimePolicy: PostFollowUpMissedTimePolicy;
  missedTimeWindowMinutes?: number | null;
  organizationId: string;
  publishedAt?: string | null;
  /** What the manual task carries: prepared copy, source link and media. */
  receipt: Record<string, unknown>;
  /** Digest of what is stored now. Approving sends it back, so a change since the review is refused. */
  reviewFingerprint: string;
  scheduledAt?: string | null;
  sourcePostId: string;
  status: PostFollowUpStatus;
  /** Whether the provider is known to take it; unknown is not the same as supported. */
  support: PostFollowUpSupport;
  supportReason: string;
  url?: string | null;
}

export interface CreatePostFollowUpInput {
  action: PostFollowUpAction;
  commentary?: string;
  /** Minutes after the source goes live. */
  delayMinutes?: number;
  destinationCredentialId: string;
  idempotencyKey?: string;
  missedTimePolicy?: PostFollowUpMissedTimePolicy;
  missedTimeWindowMinutes?: number;
  /** A reviewed time. Wins over a delay. */
  scheduledAt?: string;
  sourcePostId: string;
}

export interface UpdatePostFollowUpInput {
  commentary?: string;
  delayMinutes?: number | null;
  destinationCredentialId?: string;
  missedTimePolicy?: PostFollowUpMissedTimePolicy;
  missedTimeWindowMinutes?: number | null;
  scheduledAt?: string | null;
}
