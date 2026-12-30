import type { AgentUiAction } from '@genfeedai/contracts/interfaces';

export type McpCardKind =
  | 'post'
  | 'article'
  | 'image'
  | 'video'
  | 'audio'
  | 'media'
  | 'summary';

export type McpMediaKind = 'audio' | 'image' | 'video';

/** How the content-card view arranges its cards. */
export type McpCardLayout =
  | 'calendar'
  | 'cards'
  | 'media'
  | 'organizations'
  | 'posts'
  | 'versions';

/**
 * A connected social account as the app shows it: its picture with the
 * platform badge, its name and its handle. Rendered by the shared
 * `ConnectedAccount`, so a card never draws its own account row.
 */
export interface McpCardAccount {
  avatarUrl?: string;
  handle?: string;
  name?: string;
  platform: string;
}

/** One problem a check found, shown as its own line under the account. */
export interface McpCardIssue {
  message: string;
  severity: 'error' | 'warning';
}

interface McpCardAuthor {
  name?: string;
  handle?: string;
  avatarUrl?: string;
}

export interface McpCardMedia {
  id: string;
  kind: McpMediaKind;
  url?: string;
  thumbnailUrl?: string;
}

/** One entry of a list fact: a brand with its logo, a channel with its state. */
interface McpCardFactItem {
  avatarUrl?: string;
  /** Shows the avatar frame (initials when there is no picture), for brands and people. */
  hasAvatar?: boolean;
  /** A colour the entry names, shown as a swatch. */
  color?: string;
  label: string;
  /** The brand slug of a model's maker, shown as its logo. */
  maker?: string;
  /** The connected account behind a channel; the entry then shows it like the app does. */
  account?: McpCardAccount;
  /** A social platform; the entry then shows the platform badge. */
  platform?: string;
  /** A product status ('scheduled', 'needs_review'), shown as an iconed badge. */
  status?: string;
}

/** One labelled value on a summary card (organization, role, setup state…). */
export interface McpCardFact {
  label: string;
  value: string;
  /** Replaces the plain value with a row of chips. */
  items?: McpCardFactItem[];
  /** Shows the value as a quiet status: a dot and a plain label ('completed', 'needs_attention'). */
  status?: string;
}

/** A headline figure on a summary card: credits left, credits used. */
export interface McpCardMetric {
  label: string;
  value: string;
  /** The first metric of a card is shown large. */
  isPrimary?: boolean;
  /** 0–100 when the figure is a share of a whole, drawn as a bar. */
  progress?: number;
  /** A change over a period, shown as an arrow badge. */
  trend?: { direction: 'down' | 'flat' | 'up'; label: string };
}

/** Tells the host which brand the conversation works with. */
interface McpSelectBrandAction {
  kind: 'select_brand';
  /** The brand the action selects. */
  brandId: string;
  label: string;
}

/** How a person answers an approval card; `request_changes` only on a scheduling review. */
export type McpApprovalDecision = 'approve' | 'decline' | 'request_changes';

/** Approves or declines a queued write; the view calls `resolve_approval`. */
interface McpResolveApprovalAction {
  kind: 'resolve_approval';
  approvalId: string;
  decision: McpApprovalDecision;
  label: string;
  /** The organization the approval was queued in; the view names it on the call. */
  organization?: string;
  /**
   * The posts a scheduling review's Approve schedules (#13003). Set only on a
   * review card, whose view counts the posts left out and tells the
   * conversation what was decided.
   */
  postCount?: number;
}

/** Sends a follow-up in the conversation about this result: vary it, animate it, schedule it. */
interface McpFollowUpAction {
  kind: 'follow_up';
  /** Stays available after another button of the card was sent. */
  isIndependent?: true;
  label: string;
  /** The message the button sends as the person; built by the server from fixed text and the asset id. */
  prompt: string;
}

/** A button on a card; the view runs it through the host. */
export type McpCardAction =
  | McpSelectBrandAction
  | McpResolveApprovalAction
  | McpFollowUpAction;

/** One option of a dropdown on the brief card. */
export interface McpCardComposerChoice {
  label: string;
  value: string;
}

/**
 * A brief shown as the web app's prompt bar: the prepared prompt, chips for
 * what can change, and an arrow that sends the request.
 */
export interface McpCardComposer {
  briefId: string;
  /** The brief's scenes, one per line; the bar shows it as the prompt. */
  prompt: string;
  /** Hook, scene count and brand kit revision, one line above the prompt. */
  context: string;
  format: 'video' | 'image';
  aspect?: string;
  lengthSeconds?: number;
  versionCount: number;
  /** Callable models for the format; none hides the model chip. */
  models: McpCardComposerChoice[];
}

/**
 * What a post on a scheduling review card shows beyond its preview (#13003):
 * when it goes out, every channel and setting, and the policy holds on it.
 */
/** One channel a reviewed post goes to, with its own account, time and text. */
export interface McpCardScheduleReviewChannel {
  /** Platform and account, as `linkedin · @acme`. */
  label: string;
  /** ISO time this channel publishes. */
  scheduledAt: string;
  timezone: string;
  /** The channel's own text; empty when it publishes the post's text. */
  text: string;
}

export interface McpCardScheduleReview {
  approvalId: string;
  /** Position of the post in the batch, the value `excludedIndexes` names. */
  index: number;
  channels: McpCardScheduleReviewChannel[];
  settings: string[];
  holds: string[];
  /** ISO time the post goes out. */
  scheduledAt: string;
  /** The IANA timezone the post was planned in. */
  timezone: string;
  /** Whether the person may leave this post out of the batch they approve. */
  canLeaveOut: boolean;
}

/** A model on a generation card, with its maker's logo drawn from the key. */
export interface McpCardModel {
  key: string;
  label: string;
  /** The message that picks this model; built by the server. */
  prompt: string;
  /** What it makes: `image`, `video`… */
  type: string;
}

/** What a quoted generation will make, drawn rather than listed. */
export interface McpCardGeneration {
  aspectRatio?: string;
  durationSeconds?: number;
  /** `image`, `video`, `voice`…; empty when the call named none. */
  format: string;
  /** The router chose the model, not the person. */
  isAutoPick: boolean;
  /** Whether prompt enhancement applies; absent when unknown. */
  isEnhanced?: boolean;
  /** Models of the same format to switch to. */
  choices: McpCardModel[];
  model?: Pick<McpCardModel, 'key' | 'label'>;
  /** Public outputs the model already made. */
  samples: McpCardMedia[];
}

/** One moment of a storyboard: a shot, or a timed cut inside one clip. */
export interface McpCardStoryboardFrame {
  /** Shot direction, one line each: framing, camera, action, dialogue. */
  direction: string[];
  id: string;
  label: string;
  /** The Library asset the frame is read from; absent until one is made. */
  media?: { assetId: string; atSeconds?: number; kind: 'image' | 'video' };
  /** `05–12s`; empty while a length is missing. */
  time: string;
}

/** A video's frames in order, for review before and after it renders. */
export interface McpCardStoryboard {
  frames: McpCardStoryboardFrame[];
  isPortrait: boolean;
  totalSeconds?: number;
}

/** Colour of a number that stands out, with the limits the app uses. */
export type McpCardStatTone = 'info' | 'success';

/** One row of a list: a post with its numbers, a news story, a post to review. */
export interface McpCardPost {
  account?: McpCardAccount;
  /** What this row can start in the conversation. */
  actions?: McpFollowUpAction[];
  /** Its picture, or the video whose first frame stands for it. */
  cover?: { kind: 'image' | 'video'; url: string };
  /** ISO time it was posted. */
  date?: string;
  /** Heading of the part of the list it is in; rows of one group follow each other. */
  group?: string;
  /** Short facts after the account: whose post it is, its source, its state. */
  details?: string[];
  id: string;
  /** What the link opens, for a screen reader. */
  linkLabel?: string;
  /** How far it beat the creator's usual post ("8.4x"). */
  multiple?: { tone?: McpCardStatTone; value: string };
  /** The numbers the platform reported, already formatted. */
  stats: { label: string; tone?: McpCardStatTone; value: string }[];
  text: string;
  url?: string;
}

/** A `get_insights` read a card may repeat itself. */
export interface McpCardReread {
  action: 'performance' | 'worked';
  input: Record<string, unknown>;
}

export interface McpCard {
  id: string;
  title: string;
  description: string;
  /** The description asks for an answer, so it goes once the person gave one. */
  isOnlyWhilePending?: boolean;
  /** An article's full text, for the reader. */
  body?: string;
  /** The organization a job card was created in, so polling reads it from there. */
  organization?: string;
  kind: McpCardKind;
  status: string;
  platform: string;
  date: string;
  url?: string;
  /** Names the `url` link on a summary card ("Review in Genfeed"). */
  linkLabel?: string;
  thumbnailUrl?: string;
  /** The connected account a card is about; it leads the card instead of a platform icon. */
  account?: McpCardAccount;
  /** What a check found, one line each, errors first. */
  issues?: McpCardIssue[];
  /** Brand logo or account avatar shown at the head of a summary card. */
  avatarUrl?: string;
  actions?: McpCardAction[];
  /** A quoted generation; the card leads with it. */
  generation?: McpCardGeneration;
  /** A storyboard shown as a frame grid the person reviews. */
  storyboard?: McpCardStoryboard;
  /** A brief card shown as a prompt bar; its arrow sends the request. */
  composer?: McpCardComposer;
  /** Shows the avatar frame (initials when there is no picture) without an action. */
  hasAvatar?: boolean;
  /** Labelled values of a summary card, in display order. */
  facts?: McpCardFact[];
  /** Structured prompt sections (Intent, Subject, Camera…) shown in the prompt dialog rather than inline on the card. */
  promptFacts?: McpCardFact[];
  /** Headline figures of a summary card, above its facts. */
  metrics?: McpCardMetric[];
  /** Posts, stories or review items of a summary card, one row each. */
  posts?: McpCardPost[];
  /** The read that lists `posts` again, for fresh picture links. */
  reread?: McpCardReread;
  /** Media kinds attached to a post (image, video, audio), in order. */
  attachments?: McpMediaKind[];
  author?: McpCardAuthor;
  media?: McpCardMedia[];
  /** First attached media with a URL, for a post preview player. */
  mediaKind?: McpMediaKind;
  mediaUrl?: string;
  /** A post waiting on a scheduling review card. */
  scheduleReview?: McpCardScheduleReview;
  /** A media job that has not produced its output yet; the view polls it. */
  isPending?: boolean;
  /** 0–100 when the generation reports progress. */
  progress?: number;
  stage?: string;
  /** Why a failed media job produced no file, as the generation recorded it. */
  failureReason?: string;
}

export interface McpCalendarDay {
  /** ISO date (YYYY-MM-DD). */
  date: string;
  /** A day with nothing scheduled. */
  isGap: boolean;
  posts: McpCard[];
}

interface McpCalendarView {
  days: McpCalendarDay[];
  draftsCount: number;
}

/** One organization the signed-in user can work in. */
interface McpOrganizationChoice {
  id: string;
  isActive: boolean;
  label: string;
}

/** The organization dropdown of the workspace card. */
export interface McpOrganizationSwitcher {
  /** The organization this connection works inside; empty when unknown. */
  activeId: string;
  /** The user approved organization switching for this connection. */
  canSwitch: boolean;
  choices: McpOrganizationChoice[];
}

export interface McpCardView {
  title: string;
  /** The view lists unlike cards (account, release), so a card count says nothing. */
  isCountHidden?: boolean;
  /** A queued approval: the result is an error, the card is how to resolve it. */
  isApproval?: boolean;
  /**
   * A check on a job that is still running. The card that started the job
   * follows it in place, so this one takes a line instead of a second preview.
   */
  isStatusCheck?: boolean;
  cards: McpCard[];
  total: number;
  layout: McpCardLayout;
  calendar?: McpCalendarView;
  /** Set on the workspace card; `cards` then list the active organization's brands. */
  organizations?: McpOrganizationSwitcher;
}

/** A list inside a result, with a readable entry for each thing it holds. */
export interface McpGenericSection {
  cards: McpCard[];
  title: string;
}

/**
 * How much of a result a generic card keeps. A card is for looking at, so it
 * clips; the text of a result is all some clients show, so it keeps the content.
 */
export interface McpGenericCardOptions {
  isRow: boolean;
  isWhole: boolean;
}

/** The call behind a result, which some cards and their text read. */
export interface McpToolTextContext {
  actions?: readonly AgentUiAction[];
  input?: Record<string, unknown>;
}

export interface McpAppResult {
  content: unknown[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}
