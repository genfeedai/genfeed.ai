import type { CredentialPlatform } from '@genfeedai/contracts';
import type {
  ChannelCapability,
  ChannelMediaKind,
  ChannelPublishMode,
  ChannelTargetValidationResult,
} from '@genfeedai/contracts/api-types/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import type { IconComponent } from '@genfeedai/contracts/types/icon';
import type { ConnectedAccountLinks } from '@genfeedai/props/ui/display/connected-account.props';
import type { ComponentType, ReactNode } from 'react';

export type PlatformPreviewMedia = {
  id: string;
  kind: ChannelMediaKind;
  url?: string;
  thumbnailUrl?: string;
  alt?: string;
  durationLabel?: string;
  isAnimated?: boolean;
  /** Stored pixel size; the preview follows it before the file has loaded. */
  width?: number;
  height?: number;
};

export type PlatformPreviewAuthor = {
  name?: string;
  handle?: string;
  avatarUrl?: string;
};

export type PlatformPreviewLinkCard = {
  url: string;
  domain?: string;
  title?: string;
  description?: string;
  imageUrl?: string;
};

export type PlatformPreviewThreadSegment = {
  id: string;
  caption: string;
  label?: string;
  /** The reply's own media. Left out, it is validated with the thread's media. */
  media?: PlatformPreviewMedia[];
  linkPreview?: PlatformPreviewLinkCard | null;
};

export type PlatformPreviewTarget = {
  id?: string;
  platform: CredentialPlatform | string;
  caption: string;
  /** The body of a native long-form article, shown formatted instead of `caption`. */
  articleHtml?: string;
  firstComment?: string;
  title?: string;
  author?: PlatformPreviewAuthor;
  media?: PlatformPreviewMedia[];
  settings?: Record<string, unknown>;
  /**
   * The privacy levels TikTok allows this account: null when they are not
   * known, left out by a preview that cannot know them.
   */
  tiktokPrivacyOptions?: string[] | null;
  /**
   * What the server found when it booked the post. It stands in when the
   * preview was not given what it needs to check the post itself.
   */
  bookingValidation?: ChannelTargetValidationResult;
  publishMode?: ChannelPublishMode;
  capability?: ChannelCapability;
  validation?: ChannelTargetValidationResult;
  threadSegments?: PlatformPreviewThreadSegment[];
  linkPreview?: PlatformPreviewLinkCard | null;
};

export type PlatformPreviewProps = {
  /**
   * `media` and `text` are the two halves of a post shown side by side: only
   * its pictures or video, whole, and everything else without a card.
   */
  presentation?: 'full' | 'compact' | 'media' | 'text';
  /**
   * The post is live on its network: no character counter and no engagement
   * icon row, since the real numbers live in the post's Performance cards.
   */
  isPublished?: boolean;
  post?: IPost;
  target?: PlatformPreviewTarget;
  targets?: PlatformPreviewTarget[];
  activePlatform?: CredentialPlatform | string;
  className?: string;
  emptyMessage?: string;
  /** Standalone hosts can provide their existing media player. */
  renderMedia?: (media: PlatformPreviewMedia, index: number) => ReactNode;
  statusLabel?: string;
  /**
   * Shows the status as a dot and a plain label, like a status in an app row,
   * instead of an outlined uppercase chip. `statusLabel` names it and this
   * picks the dot's colour.
   */
  statusTone?: 'destructive' | 'info' | 'secondary' | 'success' | 'warning';
  /** Controls beside the status badge, such as an open-link button. */
  headerAction?: ReactNode;
  /**
   * Where the author's name and `@handle` lead. Set it only for a real
   * connected account in a spot that is not itself a link or button.
   */
  accountLinks?: ConnectedAccountLinks;
  /**
   * Disable inferred publishing diagnostics on display-only tool previews:
   * the status badge and the issue list are both left out.
   */
  showValidation?: boolean;
  /**
   * Tallest a single picture or video may be (a CSS length). A portrait file is
   * shown whole, narrower, instead of filling the width and growing tall.
   */
  mediaMaxHeight?: string;
  /**
   * Opens the whole caption. When set, a long caption is cut to a few lines
   * with a "Read more" button that calls this with itself.
   */
  onReadMore?: (trigger: HTMLElement) => void;
};

export type CaptionPreviewState = {
  count: number;
  /** Standard length the counter shows. */
  maxLength?: number;
  /** Longest caption the channel accepts; `isOverLimit` and the cut apply past it. */
  ceiling?: number;
  isOverLimit: boolean;
  previewText: string;
  /** A post of a thread, which keeps the standard length. */
  isThreadPost?: boolean;
};

export type ResolvedPlatformPreviewTarget = PlatformPreviewTarget & {
  capability?: ChannelCapability;
  validation: ChannelTargetValidationResult;
  /** Nothing is known about the chosen TikTok privacy level: not "valid". */
  isPrivacyUnchecked: boolean;
  captionState: CaptionPreviewState;
  platformLabel: string;
  media: PlatformPreviewMedia[];
  threadSegments: PlatformPreviewThreadSegment[];
};

export type PlatformPreviewRendererProps = {
  target: ResolvedPlatformPreviewTarget;
};

export type PlatformPreviewRenderer =
  ComponentType<PlatformPreviewRendererProps>;

export type PlatformPreviewIcon = IconComponent;

export type PlatformPreviewPresentation = Pick<
  PlatformPreviewProps,
  | 'renderMedia'
  | 'statusLabel'
  | 'statusTone'
  | 'headerAction'
  | 'accountLinks'
  | 'showValidation'
  | 'mediaMaxHeight'
  | 'onReadMore'
  | 'presentation'
  | 'isPublished'
>;
export type PlatformPreviewStatus = {
  messageKey: string;
  variant: 'destructive' | 'success' | 'warning';
};
export type PlatformPreviewCaptionBodyProps = {
  text: string;
  /** What leads the caption on its first line, such as the author's name. */
  lead?: ReactNode;
  className?: string;
  /** The line limit's class; "Read more" shows once the caption passes it. */
  clampClassName?: string;
  readMoreClassName?: string;
};
export type PlatformPreviewCharacterCounterProps = {
  state: CaptionPreviewState;
};
export type PlatformPreviewCaptionProps = PlatformPreviewRendererProps & {
  className?: string;
  emptyMessage?: string;
};
export type PlatformPreviewMediaTileProps = {
  /** Aspect ratio a video tile takes until its real size is known. */
  fallbackAspect?: number;
  intrinsic?: boolean;
  item: PlatformPreviewMedia;
  index: number;
  className?: string;
  animatedConsequence?: string;
};
export type PlatformPreviewMediaGridProps = PlatformPreviewRendererProps & {
  variant?: 'grid' | 'square' | 'video' | 'vertical';
};
export type PlatformPreviewShellProps = PlatformPreviewRendererProps & {
  /** Shown under the account handle, for example "Public". */
  accountMeta?: ReactNode;
  children: ReactNode;
  className?: string;
};
export type PlatformPreviewAuthorRowProps = PlatformPreviewRendererProps & {
  meta?: ReactNode;
  size?: 'md' | 'lg';
};
export type PlatformPreviewReplyProps = PlatformPreviewRendererProps & {
  children: ReactNode;
  /** Names the reply, for example "Post 2" or "First comment". */
  label: ReactNode;
  isLast: boolean;
  testId?: string;
};
