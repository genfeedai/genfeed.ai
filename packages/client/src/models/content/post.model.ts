import { BaseEntity } from '@genfeedai/client/models/base/base-entity.model';
import type {
  CredentialPlatform,
  PostCategory,
  PostFormat,
  PostStatus,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  BrandedGenerationReceiptStateV1,
  IBrand,
  IChannelTargetError,
  ICredential,
  IIngredient,
  IOrganization,
  IPost,
  IPostAnalyticsSummary,
  ITag,
  IUser,
  SeoScorecardSnapshot,
} from '@genfeedai/contracts/interfaces';

export class Post extends BaseEntity implements IPost {
  declare public analytics?: IPostAnalyticsSummary;
  declare public totalViews?: number;
  declare public totalLikes?: number;
  declare public totalComments?: number;
  declare public totalShares?: number;
  declare public totalSaves?: number;
  declare public avgEngagementRate?: number;
  declare public user: IUser;
  declare public organization: IOrganization;
  declare public brand: IBrand;
  declare public ingredients: IIngredient[];
  declare public credential?: ICredential;
  declare public tags?: ITag[];
  declare public label: string;
  declare public description?: string;
  declare public category: PostCategory;
  declare public format?: PostFormat;
  declare public status: PostStatus;
  declare public isConvertingVideo?: boolean;
  declare public targetExecutionState: TargetExecutionState;
  declare public isProviderDraft?: boolean;
  declare public targetSettings?: IPost['targetSettings'];
  declare public visibility: PostVisibility;
  declare public platform?: CredentialPlatform;
  declare public externalId?: string;
  declare public externalShortcode?: string;
  declare public groupId?: string;
  declare public generationId?: string | null;
  declare public brandedReceiptId?: string | null;
  declare public brandedReceiptState?: BrandedGenerationReceiptStateV1 | null;
  declare public policyViolations?: IPost['policyViolations'];
  declare public qualityCheck?: IPost['qualityCheck'];
  declare public url?: string;
  declare public scheduledDate?: string | null;
  declare public lastAttemptAt?: string | null;
  declare public nextScheduledDate?: string | null;
  declare public timezone?: string | null;
  declare public uploadedAt: string;
  declare public publicationDate: string;
  declare public publishedAt?: string;
  declare public retryCount?: number;
  declare public targetError?: IChannelTargetError | null;
  declare public originalPostId?: string | null;
  declare public language?: string | null;
  declare public reviewTurboRunId?: string | null;
  declare public reviewItemId?: string | null;
  declare public parent?: string;
  declare public parentId?: string | null;
  declare public children?: IPost[];
  declare public order?: number;
  declare public variantId?: string | null;
  declare public source?: string | null;
  declare public sourceActionId?: string | null;
  declare public sourceWorkflowId?: string | null;
  declare public sourceWorkflowName?: string | null;
  declare public isShareToFeedSelected?: boolean;
  declare public isHiddenFromProfile?: boolean;
  declare public removedFromPlatformAt?: string | null;
  declare public analyticsFailureCount?: number;
  declare public isLinkTrackingEnabled?: boolean | null;
  declare public seoScore?: number | null;
  declare public seoBreakdown?: SeoScorecardSnapshot | null;
  declare public crossPosts?: IPost['crossPosts'];

  constructor(data: Partial<IPost> = {}) {
    super(data);
  }
}
