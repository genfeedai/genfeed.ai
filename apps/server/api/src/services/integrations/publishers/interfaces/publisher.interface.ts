import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import {
  CredentialPlatform,
  PostCategory,
  type PostVisibility,
  type PublishErrorKind,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  ChannelTargetSettings,
  PostFollowUpAction,
} from '@genfeedai/contracts/api-types/contracts';
import type { Organization } from '@genfeedai/prisma';

type PublisherRecordId = { toString(): string } | string;

/** Ephemeral provider media grant populated at the server execution boundary. */
export interface ServerPublisherIngredientInput {
  id?: PublisherRecordId;
  category?: string;
  mediaUrl?: string;
  /** Text alternative of an image, from the Library. */
  altText?: string | null;
}

/** API-owned post fields read by the shared publisher contract and base. */
export interface PublisherPostInput {
  category: PostCategory;
  description: string;
  externalShortcode?: string | null;
  id: PublisherRecordId;
  ingredients: Array<ServerPublisherIngredientInput | string>;
  isShareToFeedSelected?: boolean;
  label: string;
  quoteTweetId?: string;
  scheduledDate: Date;
  tags?: string[];
  visibility?: PostVisibility | null;
}

/**
 * Ephemeral scheduler metadata added only after stored target settings have
 * been resolved against the capability catalog. Publishers must never accept
 * this value directly from persisted user settings.
 */
export const WORKFLOW_APPROVED_SCHEDULE_SETTING =
  '__workflowApprovedScheduledAt';

/**
 * Ephemeral execution flag set by the scheduled-post workflow when a creator
 * chooses the TikTok native-app handoff. It is never persisted as a customer
 * channel setting; the TikTok publisher alone consumes it.
 */
export const TIKTOK_APP_HANDOFF_SETTING = '__tiktokAppHandoff';

/**
 * Result of a publish operation
 */
export interface PublishResult {
  executionState: TargetExecutionState;
  success: boolean;
  externalId: string | null;
  externalShortcode?: string | null;
  platform: CredentialPlatform | string;
  url: string;
  error?: string;
  /**
   * Stable machine code set by pre-publish validation failures (never by
   * provider errors). Its presence tells the publish worker the failure is
   * deterministic — retrying cannot succeed — and it becomes
   * `IChannelTargetError.code` instead of a message-pattern classification.
   */
  errorCode?: string;
  /**
   * What the provider's refusal means, set by a publisher that returns a
   * failure instead of throwing a `PublishError`. The publish worker acts on
   * the kind and does not read `error`.
   */
  errorKind?: PublishErrorKind;
  /**
   * How long the provider said to wait before trying again, when it refused with
   * a rate limit and gave a reset time. The publish worker schedules the next
   * attempt no earlier than this.
   */
  retryAfterMs?: number;
  /**
   * Set when the provider accepted the content but parked it as a draft on
   * its side (e.g. a Beehiiv draft execution mode) instead of making it live.
   *
   * This is a provider execution outcome, not a lifecycle or audience axis:
   * the target still reaches `TargetExecutionState.PUBLISHED` because the
   * provider record exists, but nothing is announced — no publish webhook, no
   * published activity, no repeat scheduling, and no publish timestamps.
   */
  isProviderDraft?: boolean;
  /**
   * The audience the provider actually applied, set by a publisher whose
   * provider can narrow the requested audience (a YouTube channel setting that
   * uploads privately). The worker stores it on the post so the public
   * profile never lists content the provider keeps private.
   */
  visibility?: PostVisibility;
}

/**
 * Result of validating a post against platform constraints before publishing
 */
export interface PostValidationResult {
  valid: boolean;
  error?: string;
  /** Stable machine code for the validation failure (e.g. `caption_too_long`). */
  errorCode?: string;
}

/**
 * Context for publishing - contains all necessary data
 */
export interface PublishContext {
  post: PublisherPostInput;
  credential: CredentialDocument;
  organization: Organization;
  organizationId: string;
  brandId: string;
  postId: string;
  isDraft?: boolean;
  /** Explicit scheduler evidence; parent lookup cannot verify thread children. */
  hasThreadChildren?: boolean;
  /**
   * Channel settings resolved from `post.targetSettings` against the current
   * capability catalog. Always present — publishers read it instead of the raw
   * JSON so a stale or unknown key can never reach a provider API.
   */
  settings: ChannelTargetSettings;
  /**
   * Authorized execution URL of the Library image named by the `coverImageId`
   * setting, issued inside the publishing organization by the factory. Absent
   * when the post names no cover.
   */
  coverImageUrl?: string;
  /** Canonical audience axis resolved before provider execution. */
  visibility?: PostVisibility;
}

/**
 * What a follow-up acts on, read from the source once it is live. A follow-up
 * never carries a provider id of its own; it is given the source's.
 */
export interface FollowUpSource {
  postId: string;
  /** The provider's id of the live source post. */
  externalId: string;
  externalShortcode?: string | null;
  url?: string | null;
  /**
   * The source's media, in order, for a follow-up that publishes it again.
   * Ids only: the publisher factory issues the execution URLs.
   */
  ingredients: ServerPublisherIngredientInput[];
  /** True when the source's single media item is a video. */
  isVideo: boolean;
}

/** Context for a quote, repost, reshare or Story promotion of a live post. */
export interface FollowUpPublishContext {
  action: PostFollowUpAction;
  /** The account that publishes the follow-up. */
  credential: CredentialDocument;
  organization: Organization;
  organizationId: string;
  brandId: string;
  followUpId: string;
  commentary: string;
  source: FollowUpSource;
  settings: ChannelTargetSettings;
}

/**
 * A provider upload made before the due time and not yet published, such as
 * an Instagram media container. Only `publishPrepared` of the publisher that
 * made it can publish it.
 */
export interface PreparedProviderUpload {
  /** The provider's id of the unpublished upload. */
  providerUploadId: string;
  /** After this the upload must not be published; publish from scratch instead. */
  expiresAt: Date;
}

/**
 * What media a post carries, known without any media URL
 */
export interface MediaShape {
  ingredientIds: string[];
  isImagePost: boolean;
  isCarousel: boolean;
  /** The post carries a PDF from the Library rather than an image or video. */
  isDocumentPost?: boolean;
  hasIngredients: boolean;
}

/**
 * Media info extracted from post
 */
export interface MediaInfo extends MediaShape {
  mediaUrls: string[];
  /** Alt text per media URL, in the same order; `undefined` where there is none. */
  altTexts?: Array<string | undefined>;
}

export type ThreadChild = {
  id: { toString(): string } | string;
  category?: PostCategory | string;
  description?: string | null;
  ingredients?: Array<ServerPublisherIngredientInput | string>;
  order?: number;
  /** Attempts made before this one. */
  retryCount?: number | null;
};

/**
 * Interface for platform-specific publishers
 * Each platform implements its own publishing logic
 */
export interface IPublisher {
  /**
   * The platform this publisher handles
   */
  readonly platform: CredentialPlatform;

  /**
   * Whether this platform supports text-only posts
   */
  readonly supportsTextOnly: boolean;

  /**
   * Whether this platform supports image posts
   */
  readonly supportsImages: boolean;

  /**
   * Whether this platform supports video posts
   */
  readonly supportsVideos: boolean;

  /**
   * Whether this platform supports carousel/multi-image posts
   */
  readonly supportsCarousel: boolean;

  /**
   * Whether this platform publishes a PDF document post. Absent means no.
   */
  readonly supportsDocuments?: boolean;

  /**
   * Whether this platform supports threads (linked posts)
   */
  readonly supportsThreads: boolean;

  /**
   * Publish a post to this platform
   * @param context The publishing context with all necessary data
   * @returns The result of the publish operation
   */
  publish(context: PublishContext): Promise<PublishResult>;

  /**
   * Optional: whether an earlier publish of this context, whose provider
   * outcome was never confirmed (timeout, reset, crash), landed on the
   * platform. Resolve with its result when found and null when the platform
   * confirms it is absent; throw when the platform cannot answer yet.
   * Publishers without it are retried as before.
   * @param context The publishing context of the unconfirmed attempt
   * @param attemptStartedAt When the unconfirmed attempt began
   */
  verifyPublished?(
    context: PublishContext,
    attemptStartedAt: Date,
  ): Promise<PublishResult | null>;

  /**
   * Optional: upload the post's media without publishing it, ahead of the due
   * time, so the delivery only has to publish. Resolve null when this post
   * has nothing worth preparing. A publisher with it must also implement
   * `publishPrepared`.
   * @param context The publishing context, as the delivery will build it
   */
  prepareUpload?(
    context: PublishContext,
  ): Promise<PreparedProviderUpload | null>;

  /**
   * Optional: publish an upload made by `prepareUpload` for this same context.
   * Called at most once per upload; the result means what `publish`'s does.
   * @param context The publishing context of the delivery
   * @param upload The upload `prepareUpload` returned
   */
  publishPrepared?(
    context: PublishContext,
    upload: PreparedProviderUpload,
  ): Promise<PublishResult>;

  /**
   * Optional: publish a follow-up of a live post on this platform: a quote,
   * repost, reshare or Story promotion. A publisher implements only the
   * actions its platform has; the delivery asks `supportsFollowUp` first.
   * Resolve with the result, or throw a `PublishError` for a provider failure.
   * @param context The follow-up, with the source's provider id
   */
  publishFollowUp?(context: FollowUpPublishContext): Promise<PublishResult>;

  /** Optional: the follow-up actions `publishFollowUp` implements. */
  readonly followUpActions?: readonly PostFollowUpAction[];

  /**
   * Publish thread children (for platforms that support threads)
   * @param context The publishing context
   * @param children The child posts to publish
   * @param parentExternalId The external ID of the parent post
   */
  publishThreadChildren?(
    context: PublishContext,
    children: ThreadChild[],
    parentExternalId: string,
  ): Promise<void>;

  /**
   * Build the URL for a published post
   * @param externalId The external ID of the post
   * @param credential The credential used for publishing
   * @param externalShortcode Optional shortcode (e.g., for Instagram)
   */
  buildPostUrl(
    externalId: string,
    credential: CredentialDocument,
    externalShortcode?: string,
  ): string;

  /**
   * Validate that a post can be published on this platform
   * @param context The publishing context
   * @param mediaInfo Media information for the post
   * @returns Validation result with error message if invalid
   */
  validatePost(
    context: PublishContext,
    mediaInfo: MediaInfo,
  ): PostValidationResult;
}
