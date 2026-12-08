import type { ReviewDecision } from '@genfeedai/contracts';
import type { ICredential, IPost } from '@genfeedai/contracts/interfaces';
import type { AnalyticsStat } from '@genfeedai/contracts/interfaces/analytics/analytics-ui.interface';
import type { ReactNode } from 'react';

export interface PostReviewSummary {
  generationId?: string;
  promptUsed?: string;
  reviewTurboRunId?: string;
  /** Canonical lowercase decision projected from the Post persistence value. */
  reviewDecision?: ReviewDecision;
  reviewEvents?: Array<{
    decision: ReviewDecision;
    feedback?: string;
    reviewedAt: string;
  }>;
  reviewFeedback?: string;
  reviewItemId?: string;
  reviewedAt?: string;
  sourceActionId?: string;
  sourceWorkflowId?: string;
  sourceWorkflowName?: string;
}

export interface PostDetailSidebarProps {
  post: IPost | null;
  credential: ICredential | undefined;
  scheduleDraft: string;
  isPublishBlocked?: boolean;
  /** Where the user connects an account when the post has none. */
  connectChannelHref?: string;
  /** Connected accounts a draft with no channel can be pointed at. */
  channelOptions?: ICredential[];
  /** Points the post at one of the `channelOptions`. */
  onSelectChannel?: (credentialId: string) => void | Promise<void>;
  isSavingSchedule: boolean;
  isScheduleDirty: boolean;
  isScoringSeo?: boolean;
  isSeoDirty?: boolean;
  analyticsStats: AnalyticsStat[];
  reviewSummary?: PostReviewSummary;
  onScheduleChange: (value: string) => void;
  onScheduleSave: () => void;
  onPublishNow?: () => void;
  onPublishViaTikTokApp?: () => void;
  onScoreSeo?: () => void | Promise<void>;
  onSettingsSaved?: () => Promise<void>;
  onTikTokReadinessChange?: (isReady: boolean) => void;
  /**
   * The post as the platform shows it. Pinned above the section tabs so the
   * selected piece is always in view; leave it out once a post is published.
   */
  preview?: ReactNode;
  /** A control beside the post's account, such as the Open editor icon. */
  headerAction?: ReactNode;
  /**
   * Whether a published post's performance numbers show in the inspector.
   * Turn off when the page body already shows them.
   */
  isPerformanceShown?: boolean;
  className?: string;
}

export interface InspectorSectionProps {
  title: string;
  /** One-line muted summary shown on the right of the header. */
  summary?: ReactNode;
  children: ReactNode;
  isDefaultOpen?: boolean;
  /** Keep the body mounted (hidden) while collapsed, to preserve its state. */
  isMountedWhenClosed?: boolean;
  testId?: string;
}

export interface PostSidebarDestinationProps {
  /** A control after the status badge. */
  action?: ReactNode;
  post: IPost;
  credential: ICredential | undefined;
  isPublished: boolean;
  /** Connected accounts to choose from while the post has no channel. */
  channelOptions?: ICredential[];
  onSelectChannel?: (credentialId: string) => void | Promise<void>;
}

export interface PostSidebarWhenDockProps {
  post: IPost;
  scheduleDraft: string;
  isPublishBlocked?: boolean;
  isSavingSchedule: boolean;
  isScheduleDirty: boolean;
  isPublished: boolean;
  browserTimezone: string;
  /** False while a required TikTok setting is missing; blocks publishing. */
  isTikTokReady?: boolean;
  /** False when the post's target has no connected account; blocks publishing and scheduling. */
  isChannelConnected?: boolean;
  /** True when the target's account exists but needs reconnecting. */
  isChannelReconnectNeeded?: boolean;
  /** Where the user connects an account; shown while no channel is connected. */
  connectChannelHref?: string;
  onScheduleChange: (value: string) => void;
  onScheduleSave: () => void;
  onPublishNow?: () => void;
  onPublishViaTikTokApp?: () => void;
}

export interface PostSidebarLineageProps {
  reviewSummary: PostReviewSummary;
}
