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
  label: string;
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

/** Approves or declines a queued write; the view calls `resolve_approval`. */
interface McpResolveApprovalAction {
  kind: 'resolve_approval';
  approvalId: string;
  decision: 'approve' | 'decline';
  label: string;
  /** The organization the approval was queued in; the view names it on the call. */
  organization?: string;
}

/** Sends a follow-up in the conversation about this result: vary it, animate it, schedule it. */
interface McpFollowUpAction {
  kind: 'follow_up';
  label: string;
  /** The message the button sends as the person; built by the server from fixed text and the asset id. */
  prompt: string;
}

/**
 * The person's answer to a release they reviewed on its card (#13003). Approve
 * repeats the reviewed call, confirmed; changes and reject send `prompt` into
 * the conversation and schedule nothing.
 */
export interface McpReviewReleaseAction {
  kind: 'review_release';
  decision: 'approve' | 'changes' | 'reject';
  label: string;
  /** The releases it answers for, by position in the reviewed call; absent for all of them. */
  indexes?: number[];
  /** The message changes and reject send as the person; built by the server from fixed text. */
  prompt?: string;
  /** The organization the call ran in; the view names it on the repeated call. */
  organization?: string;
}

/** A button on a card; the view runs it through the host. */
export type McpCardAction =
  | McpSelectBrandAction
  | McpResolveApprovalAction
  | McpFollowUpAction
  | McpReviewReleaseAction;

/** The call a review card replays, as the model made it. */
export type ReleaseReviewReplayTarget = Pick<
  McpReleaseReviewReplay,
  'action' | 'name'
>;

/**
 * The call a release review card repeats when the person approves, carried in
 * the result's `_meta` so the model never reads it. `digests` fingerprint what
 * the card showed for each release, so a changed release is refused.
 */
export interface McpReleaseReviewReplay {
  /** The public tool the model called. */
  name: string;
  /** The catalog action of a merged tool (`schedule_release` → `create`). */
  action?: string;
  /** The reviewed input, without `confirmed` and `reviewDigests`. */
  input: Record<string, unknown>;
  /** One per release of `input`, in order. */
  digests: string[];
}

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

export interface McpCard {
  id: string;
  title: string;
  description: string;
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
  /** A brief card shown as a prompt bar; its arrow sends the request. */
  composer?: McpCardComposer;
  /** Shows the avatar frame (initials when there is no picture) without an action. */
  hasAvatar?: boolean;
  /** Labelled values of a summary card, in display order. */
  facts?: McpCardFact[];
  /** Headline figures of a summary card, above its facts. */
  metrics?: McpCardMetric[];
  /** Media kinds attached to a post (image, video, audio), in order. */
  attachments?: McpMediaKind[];
  author?: McpCardAuthor;
  media?: McpCardMedia[];
  /** First attached media with a URL, for a post preview player. */
  mediaKind?: McpMediaKind;
  mediaUrl?: string;
  /** The release of a review card this post belongs to, by position in the call. */
  releaseIndex?: number;
  /** A media job that has not produced its output yet; the view polls it. */
  isPending?: boolean;
  /** 0–100 when the generation reports progress. */
  progress?: number;
  stage?: string;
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
  cards: McpCard[];
  total: number;
  layout: McpCardLayout;
  calendar?: McpCalendarView;
  /** Set on the workspace card; `cards` then list the active organization's brands. */
  organizations?: McpOrganizationSwitcher;
}

export interface McpAppResult {
  content: unknown[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}
