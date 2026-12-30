import type {
  McpApprovalDecision,
  McpCard,
  McpCardAction,
  McpCardFact,
  McpCardGeneration,
  McpCardMetric,
  McpCardPost,
  McpCardScheduleReview,
  McpCardStoryboard,
  McpCardStoryboardFrame,
  McpCardView,
  McpOrganizationSwitcher,
} from '@mcp/shared/interfaces/mcp-app.interface';
import type { ImgHTMLAttributes, ReactNode } from 'react';

interface PreviewRequestOptions {
  /** How long to wait for the host's answer; 10 seconds when omitted. */
  timeoutMs?: number;
}
export interface PreviewBridge {
  origins: readonly string[];
  displayModes: string[];
  request(
    method: string,
    params: Record<string, unknown>,
    options?: PreviewRequestOptions,
  ): Promise<unknown>;
  notify(message: string): void;
  resize(): void;
}
export interface PreviewProps {
  result: unknown;
  notice: string;
  bridge: PreviewBridge;
}
export interface FollowUpState {
  status: 'pending' | 'accepted' | 'failed' | 'unknown';
  prompt: string;
  label: string;
}
export interface OrganizationSwitcherProps {
  error: string;
  isSwitching: boolean;
  onSwitch(organizationId: string): void;
  switcher: McpOrganizationSwitcher;
}
export interface CardPagesOptions {
  view: McpCardView | undefined;
  /** Every card picks a brand; the list is shown whole. */
  isBrandList: boolean;
  onTurn(): void;
}
interface CardPager {
  hasNext: boolean;
  hasPrevious: boolean;
  nextLabel: string;
  onNext(): void;
  onPrevious(): void;
  previousLabel: string;
  status: string;
}
export interface CardPages {
  cards: readonly McpCard[];
  pager?: CardPager;
}
export interface CardPromptDetails {
  facts?: readonly McpCardFact[];
  text?: string;
}
export interface CardPromptRequest {
  title: string;
  trigger: HTMLElement;
  prompt: CardPromptDetails;
}
type OpenPromptHandler = (request: CardPromptRequest) => void;
export interface CardPreviewProps {
  item: McpCard;
  bridge: PreviewBridge;
  openImage(src: string, title: string, trigger: HTMLElement): void;
  /** Opens a media card's full prompt (structured sections and/or text) in a compact dialog. */
  openPrompt: OpenPromptHandler;
  /** Opens an article's or a post's full text in the reader. */
  openArticle(title: string, content: string, trigger: HTMLElement): void;
  /** The brand the user picked in this view, if any. */
  selectedId?: string;
  /** Decisions taken on queued approvals in this view, by approval id. */
  resolvedApprovals?: Readonly<Record<string, McpApprovalDecision>>;
  /** Posts the person left out of a scheduling review, by approval id. */
  leftOutPosts?: Readonly<Record<string, readonly number[]>>;
  /** Leaves a post of a scheduling review out, or puts it back. */
  onToggleLeaveOut?(approvalId: string, index: number): void;
  /** A selection is on its way to the host; card actions wait for it. */
  isActionPending?: boolean;
  followUpState?: FollowUpState;
  /** What was sent from each row of a list card, by row id. */
  followUps?: ReadonlyMap<string, FollowUpState>;
  /** `rowId` names the row of a list card the button belongs to. */
  onAction(action: McpCardAction, rowId?: string): void;
}
interface SummaryMediaOptions {
  /** Fills a sized frame instead of keeping the file's own size. */
  isFill?: boolean;
  onError?(): void;
}
export interface GenerationSummaryProps
  extends Pick<
    SummaryCardProps,
    'bridge' | 'followUpState' | 'isActionPending' | 'item' | 'onAction'
  > {
  generation: McpCardGeneration;
  renderMedia: SummaryCardProps['renderMedia'];
}
type ReadPosts = () => Promise<McpCardPost[]>;
export interface PostListProps {
  followUps?: ReadonlyMap<string, FollowUpState>;
  isActionPending: boolean;
  onAction(action: McpCardAction, rowId: string): void;
  onResize(): void;
  origins: readonly string[];
  posts: McpCardPost[];
  /** Reads the posts again for fresh picture links; absent when they cannot be. */
  onReread?: ReadPosts;
  /** The control that opens a post, drawn by the card so it goes through the host. */
  renderLink(url: string, label: string): ReactNode;
}
export interface SummaryCardProps {
  renderMedia(item: McpCard, options?: SummaryMediaOptions): ReactNode;
  item: McpCard;
  bridge: PreviewBridge;
  isActionPending: boolean;
  isSelected: boolean;
  followUpState?: FollowUpState;
  followUps?: ReadonlyMap<string, FollowUpState>;
  onAction(action: McpCardAction, rowId?: string): void;
  /** The decision taken on a queued approval from this view, once it went through. */
  resolvedDecision?: McpApprovalDecision;
  when: string;
}
/** A post's lines on a scheduling review card (#13003). */
export interface ScheduleReviewDetailsProps {
  review: McpCardScheduleReview;
  isActionPending: boolean;
  isLeftOut: boolean;
  /** The card was answered, so the post can no longer be left out. */
  isResolved: boolean;
  onToggleLeaveOut?(approvalId: string, index: number): void;
}
/** What the lightbox shows: an image (with optional prompt), a prompt sheet, or an article's/post's full text. */
export interface ImagePreview {
  src?: string;
  content?: string;
  prompt?: CardPromptDetails;
  title: string;
  trigger: HTMLElement;
}
export interface MediaPreviewProps
  extends Pick<CardPreviewProps, 'bridge' | 'item' | 'openImage'> {
  onError(): void;
  /** Fills a sized media tile instead of keeping the file's own size. */
  isFill?: boolean;
}
export interface IconActionProps {
  label: string;
  icon: ReactNode;
  /** Opens this address through the host; otherwise the action runs `onClick`. */
  url?: string;
  bridge: PreviewBridge;
  onClick?(trigger: HTMLElement): void;
}
export interface BrandListProps {
  items: McpCard[];
  bridge: PreviewBridge;
  isActionPending: boolean;
  selectedId: string;
  onAction(action: McpCardAction): void;
}
export interface DescriptionProps {
  content: string;
  bridge: PreviewBridge;
}
export interface PendingResponse {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}
export interface CardBoundaryProps {
  children: ReactNode;
  /** What the card says in words, shown if its view cannot render. */
  fallback: string;
}
export interface CardBoundaryState {
  hasError: boolean;
}
/** The `next/image` props the shared components pass, minus Next's loader. */
export interface CardImageProps
  extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'alt' | 'src'> {
  alt: string;
  fill?: boolean;
  priority?: boolean;
  quality?: number | string;
  src: string;
  unoptimized?: boolean;
}
export interface StatusBadgeProps {
  /** Product status or role ('scheduled', 'needs_review', 'Admin'). */
  status: string;
  /** Replaces the status's default label. */
  label?: string;
}
export interface FactValueProps {
  fact: McpCardFact;
}
export interface MetricListProps {
  metrics: McpCardMetric[];
}

export interface VersionSplitProps
  extends Pick<CardPreviewProps, 'followUpState' | 'onAction'> {
  current: McpCard;
  isActionPending: boolean;
  /** The version has a file address the card may show. */
  hasFile: boolean;
  /** The file itself would not load. */
  hasMediaError: boolean;
  isReloading: boolean;
  isUntrackable: boolean;
  /** The finished file, once there is one to show. */
  media: ReactNode;
  /** Reads the asset again for a fresh link; absent when there is no id. */
  onReload?: VoidFunction;
}
export interface PendingPreviewProps {
  current: McpCard;
  /** The job has no id, so nothing will poll it. */
  isUntrackable: boolean;
  /** What happens next when the job can be followed. */
  waitingNotice: string;
}
export interface StatusCheckLineProps {
  current: McpCard;
  /** Opens the full preview, for a job whose own card is not in this chat. */
  onShowPreview: VoidFunction;
}
export interface ReloadPreviewButtonProps {
  isReloading: boolean;
  /** Absent when there is no asset id to read again. */
  onReload?: VoidFunction;
}
export interface VersionReviewItemProps extends CardPreviewProps {
  currentItem: McpCard;
  onUpdate(item: McpCard, current: McpCard): void;
}
export interface VersionsReviewProps {
  cards: McpCard[];
  followUps: ReadonlyMap<string, FollowUpState>;
  isActionPending: boolean;
  onAction(action: McpCardAction, cardId: string): void;
  renderVersion(
    item: McpCard,
    current: McpCard,
    onUpdate: VersionReviewItemProps['onUpdate'],
  ): ReactNode;
}

export interface StoryboardReviewProps {
  bridge: PreviewBridge;
  /** The organization the run belongs to; frame reads are made there. */
  organization?: string;
  storyboard: McpCardStoryboard;
}

/** One frame's picture, or why there is none. */
export interface StoryboardFramePictureProps {
  frame: McpCardStoryboardFrame;
  /** Alt text of the picture. */
  label: string;
  /** The asset's signed link; `null` when it could not be read. */
  url: string | null | undefined;
  onError(): void;
  /** The picture is on screen and still needs its link. */
  onShow(): void;
}
