import type {
  CredentialPlatform,
  PostCategory,
  PostFormat,
  PostStatus,
  PostVisibility,
  ReviewDecision,
  SourcePostVariationPlatform,
  TargetExecutionState,
} from '../..';
import type { ContentLanguage } from '../../api-types/contracts/content-language.contract';
import type { IPostAnalyticsSummary } from '../analytics/analytics.interface';
import type {
  IBaseEntity,
  IBrand,
  ICredential,
  IEvaluation,
  IIngredient,
  IOrganization,
  ITag,
  IUser,
} from '../index';
import type { InstagramReelAudioSelection } from '../integrations/instagram.interface';
import type { IBrandPolicyViolation } from '../organization/brand-publish-policy.interface';
import type { IPublishApproval } from '../publisher/publish-approval.interface';
import type { IChannelTargetError } from '../scheduler/channel-target.interface';
import type { BrandedGenerationReceiptStateV1 } from './branded-generation.interface';
import type { PostCheckResult } from './post-check.interface';
import type { SeoScorecardSnapshot } from './seo-scorecard.interface';

/** A network where a Genfeed profile post also went live. */
export interface IPostCrossPost {
  platform: CredentialPlatform | string;
  url: string;
}

export interface IPost extends IBaseEntity {
  ingredients: IIngredient[];
  category: PostCategory;
  format?: PostFormat;
  credential?: ICredential;
  credentialId?: string;
  user: IUser;
  userId?: string;
  organization: IOrganization;
  organizationId?: string;
  /** The brand's id as the API sends it; `brand` is only populated on some reads. */
  brandId?: string;
  brand: IBrand;
  platform?: CredentialPlatform;
  externalId?: string;
  externalShortcode?: string;
  groupId?: string;
  campaignId?: string | null;
  url?: string;
  /** Public reads of a Genfeed profile post: the same post on each network. */
  crossPosts?: IPostCrossPost[];
  label?: string;
  description?: string;
  tags?: ITag[];
  status: PostStatus;
  /**
   * Derived on the server: scheduled, but still waiting for the copy of its
   * video that fits the channel. See `isConvertingChannelVideo`.
   */
  isConvertingVideo?: boolean;
  targetExecutionState: TargetExecutionState;
  /**
   * Derived on the server, never stored: the provider holds the delivery as a
   * draft (a DEV draft, a TikTok Inbox upload) and it is not a public post,
   * though its target state reads `published`. `url` is then the draft's link.
   * See `isProviderDraftDelivered`.
   */
  isProviderDraft?: boolean;
  targetSettings?: Record<string, unknown> | null;
  visibility?: PostVisibility;
  scheduledDate?: string | null;
  lastAttemptAt?: string | null;
  nextScheduledDate?: string | null;
  timezone?: string | null;
  uploadedAt: string;
  publicationDate: string;
  publishedAt?: string;
  retryCount?: number;
  targetError?: IChannelTargetError | null;
  originalPostId?: string | null;
  /** ISO 639-1 language of a translated post. */
  language?: string | null;
  reviewTurboRunId?: string | null;
  reviewDecision?: ReviewDecision;
  reviewEvents?: Array<{
    decision: ReviewDecision;
    feedback?: string;
    reviewedAt: string;
  }>;
  /** Brand Policy rules this draft broke at the publish gate (#7339). */
  policyViolations?: IBrandPolicyViolation[];
  /** What the free check found before this post goes out. */
  qualityCheck?: PostCheckResult | null;
  reviewFeedback?: string | null;
  reviewedAt?: string | null;
  reviewItemId?: string | null;
  reviewVersionPinId?: string | null;
  publishApprovalId?: string | null;
  publishApproval?: IPublishApproval | null;
  analytics?: IPostAnalyticsSummary;
  totalViews?: number;
  totalLikes?: number;
  totalComments?: number;
  totalShares?: number;
  totalSaves?: number;
  avgEngagementRate?: number;
  evalScore?: number | null;
  evaluation?: IEvaluation | null;
  seoScore?: number | null;
  seoBreakdown?: SeoScorecardSnapshot | null;
  parent?: string;
  /** Set on a thread reply or first comment: the post it belongs to. */
  parentId?: string | null;
  children?: IPost[];
  order?: number;
  isShareToFeedSelected?: boolean;
  isHiddenFromProfile?: boolean;
  /** When its network was found to no longer have the post. */
  removedFromPlatformAt?: string | null;
  /** Failed analytics collections in a row; see `needsLiveCheck`. */
  analyticsFailureCount?: number;
  /** Null follows the organization's link tracking setting. */
  isLinkTrackingEnabled?: boolean | null;
  platformUrl?: string | null;
  sourceActionId?: string | null;
  listeningTopicId?: string | null;
  listeningThemeId?: string | null;
  listeningEvidenceIds?: string[];
  source?: string | null;
  sourceWorkflowId?: string | null;
  sourceWorkflowName?: string | null;
  contentRunId?: string | null;
  generationId?: string | null;
  /** Branded generation receipt that produced the text, with its state when the dispatch finished. */
  brandedReceiptId?: string | null;
  brandedReceiptState?: BrandedGenerationReceiptStateV1 | null;
  variantId?: string | null;
  workflowExecutionId?: string | null;
}

export type PostVariationSourceKind =
  | 'owned-post'
  | 'source-post'
  | 'trend-reference';

export type PostVariationVoiceMode = 'brand-voice' | 'organization-defaults';

export interface GenerateSourcePostVariationsInput {
  count?: number;
  platform: SourcePostVariationPlatform;
  postId?: string;
  sourcePostId?: string;
  sourceReferenceId?: string;
  trendId?: string;
}

export interface IPostVariationMeta {
  actualCount: number;
  creditCost: number;
  /**
   * Optional on the client: the response meta is cast from transport JSON
   * without runtime validation, so consumers must guard before rendering.
   */
  groupId?: string;
  partialReason?: string;
  requestedCount: number;
  /** Optional on the client for the same unvalidated-transport reason. */
  reviewTurboRunId?: string;
  sourceKind: PostVariationSourceKind;
  voiceMode: PostVariationVoiceMode;
  voiceModeLabel: string;
}

export interface IPostVariationResult {
  meta: IPostVariationMeta;
  posts: IPost[];
}

export interface IPostTranslationResult {
  creditCost: number;
  drafts: IPost[];
  /** Languages that produced no draft; they were not charged. */
  failedLanguages: ContentLanguage[];
}

export interface IPostPlatformConfig {
  credentialId: string;
  platform: string;
  handle: string;
  label: string;
  description: string;
  overrideSchedule: boolean;
  customScheduledDate: string;
  targetExecutionState: TargetExecutionState;
  visibility: PostVisibility;
  enabled: boolean;
  /** YouTube only: the audience declaration. */
  isMadeForKids?: boolean;
  isCredentialValid?: boolean;
  category?: PostCategory;
  isShareToFeedSelected?: boolean;
  /** Instagram only: publish as a Story instead of a post or Reel. */
  isStory?: boolean;
  /** Instagram only: the music attached to a Reel. */
  reelAudio?: InstagramReelAudioSelection;
  /** Instagram only: publish a Reel as a Trial Reel, and how it graduates. */
  trialReel?: 'manual' | 'auto';
  referenceState?: string;
  signatureIds?: string[];
}
