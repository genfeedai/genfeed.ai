import type {
  CredentialPlatform,
  PostCategory,
  PostVisibility,
  ReleaseTargetSource,
  TargetAnalyticsCapability,
  TargetAnalyticsCollectionState,
  TargetAnalyticsFreshness,
  TargetExecutionState,
  TargetValidationState,
} from '../..';
import type { IBaseEntity } from '../core/base.interface';
import type { ICredential } from '../organization/credential.interface';
import type { IPublishingProviderReadiness } from '../publisher/publishing-readiness.interface';
import type { IReleaseAttachment } from './release-attachment.interface';
import type { IScheduleStatusTransition } from './status-transition.interface';

/**
 * Provider-specific settings for a channel target (privacy, mentions, link
 * behavior, location, media options, ...). Kept as an open, string-keyed map so
 * the shared contract stays platform-agnostic — the per-platform capability
 * schema (owned by a later issue in #1123) narrows and validates these values.
 * `unknown` (never `any`) forces callers to narrow before use.
 */
export type ChannelTargetSettings = Record<string, unknown>;

export interface IChannelTargetAnalyticsSnapshot {
  comments: number;
  engagementRate: number;
  /** What X shows as "views". Null when the platform did not report it. */
  impressions: number | null;
  likes: number;
  saves: number;
  shares: number;
  /** ISO 8601 day represented by the daily analytics snapshot. */
  snapshotDate: string;
  /** ISO 8601 timestamp of the most recent write to the snapshot. */
  updatedAt: string;
  views: number;
}

export interface IChannelTargetAnalyticsCollectionError {
  code: string;
  failedAt: string;
  isRetryable: boolean;
  message: string;
}

export interface IChannelTargetAnalyticsCollection {
  capability: TargetAnalyticsCapability;
  error: IChannelTargetAnalyticsCollectionError | null;
  freshness: TargetAnalyticsFreshness;
  lastCollectedAt: string | null;
  requestedAt: string | null;
  state: TargetAnalyticsCollectionState;
}

export type IChannelTargetAnalyticsSummary =
  | {
      collection: IChannelTargetAnalyticsCollection;
      snapshot: IChannelTargetAnalyticsSnapshot;
      state: 'ready';
    }
  | {
      collection: IChannelTargetAnalyticsCollection;
      snapshot: null;
      state: 'unavailable';
    };

/**
 * Structured failure detail for a channel target, surfaced to the calendar and
 * public API so operators can tell retryable provider hiccups from permanent
 * failures without reading raw logs.
 */
export interface IChannelTargetError {
  /** Stable machine code (provider error code or internal classification). */
  code: string;
  /** Human-readable message safe to show in the UI. */
  message: string;
  /** Whether the scheduler may retry this target. */
  isRetryable: boolean;
  /** ISO 8601 timestamp of when the failure was recorded. */
  failedAt?: string | null;
  /** Raw provider payload for debugging; narrow before use. */
  providerDetail?: unknown;
}

/**
 * One channel destination within a release group: a single platform + credential
 * pairing with its own desired time, provider settings, validation result, and
 * execution outcome. This is the unit a worker updates as it publishes.
 */
export interface IChannelTarget extends IBaseEntity {
  /** Release group this target belongs to. */
  releaseId: string;
  platform: CredentialPlatform;
  /** Content category used by canonical Publish list filters. */
  category?: PostCategory;
  /** Credential used to publish; relation is hydrated in serialized responses. */
  credentialId: string;
  credential?: ICredential;
  /** Desired publish time (ISO 8601); may override the release-level time. */
  scheduledAt?: string | null;
  /** IANA timezone identifier the `scheduledAt` value is anchored to. */
  timezone: string;
  /** Provider-specific overrides for this target. */
  settings: ChannelTargetSettings;
  /** Audience visibility, independent from publish execution lifecycle. */
  visibility: PostVisibility;
  validationState: TargetValidationState;
  /** Non-empty when `validationState` is `WARNING` or `INVALID`. */
  validationIssues: string[];
  /**
   * Provider credential/setup readiness surfaced before scheduling. This
   * contains only sanitized diagnostics; raw provider payloads stay out of the
   * public scheduler response.
   */
  readiness?: IPublishingProviderReadiness | null;
  /**
   * Derived on the server: scheduled, but still waiting for the copy of its
   * video that fits the channel. See `isConvertingChannelVideo`.
   */
  isConvertingVideo?: boolean;
  executionState: TargetExecutionState;
  /**
   * Derived on the server: `executionState` stays `published` because delivery
   * finished, but the provider holds a draft (a DEV draft, a TikTok Inbox
   * upload) that a person still has to publish there. Not a public post.
   */
  isProviderDraft?: boolean;
  /** When its network was found to no longer have the post. */
  removedFromPlatformAt?: string | null;
  /** Failed analytics collections in a row; see `needsLiveCheck`. */
  analyticsFailureCount?: number;
  /**
   * Whether this target was placed by hand, by a workflow run, or by an agent.
   * Derived from the target's provenance columns — never stored on its own — so
   * the calendar can filter automation output without leaking run identifiers.
   */
  source: ReleaseTargetSource;
  /** Latest exact-target analytics snapshot, or an explicit empty state. */
  analytics: IChannelTargetAnalyticsSummary;
  /** Provider's ID for the published item (used for analytics reconciliation). */
  externalProviderId?: string | null;
  /** Provider's short code / permalink slug, when distinct from the ID. */
  externalShortcode?: string | null;
  /** Public URL of the published item, once known. */
  url?: string | null;
  error?: IChannelTargetError | null;
  /** Attempts made so far; drives retry/backoff decisions. */
  retryCount: number;
  /** ISO 8601 timestamp of the most recent publish attempt. */
  lastAttemptAt?: string | null;
  /** ISO 8601 timestamp the target reached `PUBLISHED`. */
  publishedAt?: string | null;
  /** Durable workflow execution backing the latest scheduled run, when present. */
  workflowExecutionId?: string | null;
  /**
   * Idempotency key scoping a single publish attempt for this target, so worker
   * retries never double-post.
   */
  idempotencyKey?: string | null;
  /** Ordering of this target within the release (for UI + deterministic runs). */
  order: number;
  /** Per-target attachments (first comment, thread, signature). */
  attachments?: IReleaseAttachment[];
  /** Audit trail of execution-state changes for this target. */
  statusTransitions?: IScheduleStatusTransition[];
}
