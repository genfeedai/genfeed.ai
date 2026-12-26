import { createHash } from 'node:crypto';
import { getToolByName } from '@genfeedai/actions';
import type {
  IScheduledReleaseBatchPending,
  IScheduledReleaseBatchPost,
} from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { McpApprovalAnswer } from '@mcp/shared/interfaces/approval.interface';
import {
  SCHEDULE_REVIEW_DIGEST_META_KEY,
  WORKFLOW_REVIEW_META_KEY,
} from '@mcp/ui/card-approval-proof';
import {
  CLIENT_CAPABILITIES_META_KEY,
  createRequestStateCodec,
  type InputRequiredResult,
  inputRequired,
  inputResponse,
  PROTOCOL_VERSION_META_KEY,
  type RequestStateCodec,
  type ServerContext,
} from '@modelcontextprotocol/server';

/**
 * In-conversation approval (#9647). When a call needs approval and the client
 * can show a form, the server asks the person directly (an MCP elicitation)
 * instead of only linking to the review inbox. The client shows the prompt and
 * retries the same call with the person's answer; the answer never passes
 * through the model. The approval id rides in signed request state, bound to
 * the caller's token, so a client cannot point an answer at another approval.
 */

const APPROVAL_INPUT_KEY = 'approval';
const APPROVAL_PROMPT_TTL_SECONDS = 600;

export interface ApprovalPromptState {
  approvalId: string;
  /**
   * Digest of the posts a scheduling review showed (#13003): an approve given
   * in the prompt runs only while the posts still read the same.
   */
  reviewDigest?: string;
  toolName: string;
}

export interface ApprovalPromptRound {
  /** The person's decision, when this call is the retry carrying one. */
  answer?: McpApprovalAnswer;
  /** This call already showed the prompt; never show it twice. */
  wasPrompted: boolean;
}

/**
 * A request-state codec keyed from the service key the MCP server already
 * shares with the API, so no new secret is needed. Null without a service key
 * or a caller token: the call then keeps the review-inbox link only.
 */
export function createApprovalPromptCodec(
  serviceKey: unknown,
  callerToken: string | undefined,
): RequestStateCodec<ApprovalPromptState> | null {
  if (typeof serviceKey !== 'string' || !serviceKey || !callerToken) {
    return null;
  }
  const key = createHash('sha256')
    .update(`genfeed.mcp.approval-prompt:${serviceKey}`)
    .digest();
  const caller = createHash('sha256').update(callerToken).digest('base64url');
  return createRequestStateCodec<ApprovalPromptState>({
    bind: (ctx) => `${ctx.mcpReq.method}\0${caller}`,
    key: new Uint8Array(key),
    ttlSeconds: APPROVAL_PROMPT_TTL_SECONDS,
  });
}

/**
 * Whether this request can carry an approval prompt: a 2026-07-28 request
 * (per-request envelope) from a client that declared form elicitation. Older
 * stateless connections cannot answer mid-call, so they keep the inbox link.
 */
export function canPromptForApproval(ctx: ServerContext): boolean {
  const envelope = ctx.mcpReq.envelope as Record<string, unknown> | undefined;
  if (typeof envelope?.[PROTOCOL_VERSION_META_KEY] !== 'string') return false;
  const capabilities = envelope[CLIENT_CAPABILITIES_META_KEY];
  const elicitation = isRecord(capabilities)
    ? capabilities.elicitation
    : undefined;
  if (!isRecord(elicitation)) return false;
  return Object.keys(elicitation).length === 0 || isRecord(elicitation.form);
}

function isApprovalPromptState(value: unknown): value is ApprovalPromptState {
  return (
    isRecord(value) &&
    typeof value.approvalId === 'string' &&
    value.approvalId.length > 0 &&
    typeof value.toolName === 'string' &&
    (value.reviewDigest === undefined || typeof value.reviewDigest === 'string')
  );
}

/**
 * Read the person's answer from a retried call. The request state has already
 * been verified by the server's codec; unsigned state reads as a raw string
 * and is ignored. Accept approves, decline declines, and cancel (or no answer)
 * runs nothing and leaves the approval pending in the review inbox.
 */
export function readApprovalPromptRound(
  ctx: ServerContext,
  toolName: string,
): ApprovalPromptRound {
  const state = ctx.mcpReq.requestState<unknown>();
  if (!isApprovalPromptState(state) || state.toolName !== toolName) {
    return { wasPrompted: false };
  }
  const response = inputResponse(ctx.mcpReq.inputResponses, APPROVAL_INPUT_KEY);
  const decision =
    response.kind !== 'elicit' || response.action === 'cancel'
      ? 'cancel'
      : response.action === 'accept'
        ? 'approve'
        : 'decline';
  return {
    answer: {
      approvalId: state.approvalId,
      decision,
      ...(state.reviewDigest ? { reviewDigest: state.reviewDigest } : {}),
    },
    wasPrompted: true,
  };
}

interface PendingApproval {
  approvalId: string;
  /** Set for a scheduled release batch (#10134). */
  batch?: IScheduledReleaseBatchPending;
  estimatedCredits?: number;
  maximumCredits?: number;
  /** Server wording for a usage ceiling or a variable price. */
  pricingSummary?: string;
  /** Digest of the posts a scheduling review showed (#13003). */
  reviewDigest?: string;
  toolName: string;
}

function isBatchPending(
  value: unknown,
): value is IScheduledReleaseBatchPending {
  return (
    isRecord(value) &&
    Array.isArray(value.posts) &&
    typeof value.total === 'number' &&
    typeof value.isApprovableHere === 'boolean'
  );
}

function readPendingApproval(result: unknown): PendingApproval | null {
  if (!isRecord(result) || !isRecord(result.structuredContent)) return null;
  const content = result.structuredContent;
  if (
    content.code !== 'approval_pending' ||
    typeof content.approvalId !== 'string' ||
    typeof content.toolName !== 'string'
  ) {
    return null;
  }
  const reviewDigest = isRecord(result._meta)
    ? result._meta[SCHEDULE_REVIEW_DIGEST_META_KEY]
    : undefined;
  return {
    ...(typeof reviewDigest === 'string' && reviewDigest
      ? { reviewDigest }
      : {}),
    approvalId: content.approvalId,
    ...(isBatchPending(content.batch) ? { batch: content.batch } : {}),
    ...(typeof content.estimatedCredits === 'number'
      ? { estimatedCredits: content.estimatedCredits }
      : {}),
    ...(typeof content.maximumCredits === 'number'
      ? { maximumCredits: content.maximumCredits }
      : {}),
    ...(typeof content.pricingSummary === 'string' && content.pricingSummary
      ? { pricingSummary: content.pricingSummary }
      : {}),
    toolName: content.toolName,
  };
}

const PREVIEW_MAX_LINES = 24;
const PREVIEW_MAX_CHARS = 2400;
/** Repeated spaces, or any whitespace other than a single space. */
const UNUSUAL_WHITESPACE = /\s\s|[^\S ]/;
const STARTS_WITH_VOWEL = /^[aeiou]/i;

/** Whether a string would read as another JSON value (a number, null, "x"). */
function readsAsJson(value: string): boolean {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * A string exactly as stored: plain text as is, and quoted with escapes when
 * it is empty, has line breaks, tabs, repeated or edge spaces, or would read
 * as another value (the text "null" or "42"), so nothing is hidden.
 */
function previewString(value: string): string {
  const isPlain =
    value !== '' &&
    value === value.trim() &&
    !UNUSUAL_WHITESPACE.test(value) &&
    !readsAsJson(value);
  return isPlain ? value : JSON.stringify(value);
}

function isScalar(value: unknown): boolean {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}

/**
 * Every value the call carries, nested objects included, as "path: value"
 * lines. Nulls and empty values are shown too, since they can clear a field.
 * A list of plain values is shown as one JSON list, keeping each item's
 * boundary and type. Returns null when a value cannot be shown in full: the
 * person must not approve something they cannot see, so the call keeps the
 * inbox link.
 */
function previewLines(value: unknown, path: string): string[] | null {
  if (value === undefined) return [];
  if (typeof value === 'string') return [`- ${path}: ${previewString(value)}`];
  if (isScalar(value)) return [`- ${path}: ${String(value)}`];
  if (Array.isArray(value)) {
    if (value.every(isScalar)) return [`- ${path}: ${JSON.stringify(value)}`];
    return collectLines(
      value.map((entry, index) => [`${path}[${index}]`, entry]),
    );
  }
  if (isRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return [`- ${path}: {}`];
    return collectLines(
      entries.map(([key, entry]) => [`${path}.${key}`, entry]),
    );
  }
  return null;
}

function collectLines(entries: [string, unknown][]): string[] | null {
  const lines: string[] = [];
  for (const [path, entry] of entries) {
    const entryLines = previewLines(entry, path);
    if (!entryLines) return null;
    lines.push(...entryLines);
  }
  return lines;
}

/**
 * The call's own arguments, so the person can check what they approve (the
 * organization, text, destination, timing) when the client shows nothing but
 * this prompt. Null when the arguments are too large or too complex to show
 * in full.
 */
function argumentPreview(args: Record<string, unknown>): string[] | null {
  const lines = collectLines(Object.entries(args));
  if (
    !lines ||
    lines.length > PREVIEW_MAX_LINES ||
    lines.join('\n').length > PREVIEW_MAX_CHARS
  ) {
    return null;
  }
  return lines;
}

function postPromptLines(
  post: IScheduledReleaseBatchPost,
  n: number,
): string[] {
  const media = post.media.length
    ? `${post.media.length} ${post.media.length === 1 ? 'file' : 'files'} in this order: ${post.media
        .map(
          (item) =>
            `${item.order + 1}. ${item.kind} ${item.url ? previewString(item.url) : '(no link)'}`,
        )
        .join(', ')}`
    : 'no media';
  return [
    `Post ${n}: ${post.platform}${post.accountLabel ? ` on ${post.accountLabel}` : ''}, ${post.scheduledAt ?? 'no time set'}`,
    `- text: ${previewString(post.text)}`,
    `- media: ${media}`,
  ];
}

const COMPACT_TEXT_CHARS = 120;

/** One line per post: where, when, its title and the start of its text. */
function compactPostLine(post: IScheduledReleaseBatchPost, n: number): string {
  const text = post.text.replace(/\s+/g, ' ').trim();
  const shown =
    text.length > COMPACT_TEXT_CHARS
      ? `${text.slice(0, COMPACT_TEXT_CHARS)}...`
      : text;
  return `${n}. ${post.platform}${post.accountLabel ? ` on ${post.accountLabel}` : ''}, ${post.scheduledAt ?? 'no time set'}, ${previewString(post.title)}: ${previewString(shown)}`;
}

/**
 * Every post of the batch, so the person approves what they read: each post in
 * full when they fit, otherwise one line per post (the card shows each in
 * full). A batch that cannot be shown in either form is reviewed and approved
 * once in Genfeed, and the chat offers no approval for it.
 */
function batchPromptMessage(
  batch: IScheduledReleaseBatchPending,
): string | null {
  if (
    !batch.isApprovableHere ||
    batch.posts.length === 0 ||
    batch.posts.length !== batch.total
  ) {
    return null;
  }
  const noun = batch.total === 1 ? 'post' : 'posts';
  const question = `Genfeed needs your approval. Schedule ${batch.total} ${noun}?`;
  const closing = 'Accept to schedule them now, or decline to cancel.';
  const full = [
    question,
    ...batch.posts.flatMap((post, index) => postPromptLines(post, index + 1)),
    closing,
  ].join('\n');
  if (full.length <= PREVIEW_MAX_CHARS * 2) return full;
  const compact = [
    question,
    'Text is shortened here; the approval card shows each post in full.',
    ...batch.posts.map((post, index) => compactPostLine(post, index + 1)),
    closing,
  ].join('\n');
  return compact.length <= PREVIEW_MAX_CHARS * 4 ? compact : null;
}

/**
 * The question the person sees, e.g. "Generate an image with flux-pro?", with
 * every argument listed. Null when the arguments cannot be shown in full.
 */
export function approvalPromptMessage(
  pending: Pick<
    PendingApproval,
    | 'batch'
    | 'estimatedCredits'
    | 'maximumCredits'
    | 'pricingSummary'
    | 'toolName'
  >,
  args: Record<string, unknown>,
): string | null {
  if (pending.batch) return batchPromptMessage(pending.batch);
  const preview = argumentPreview(args);
  if (!preview) return null;
  const action =
    pending.toolName === 'generate' && typeof args.type === 'string'
      ? `Generate ${STARTS_WITH_VOWEL.test(args.type) ? 'an' : 'a'} ${args.type}${
          typeof args.model === 'string' && args.model
            ? ` with ${args.model}`
            : ''
        }`
      : `Run "${getToolByName(pending.toolName)?.title ?? pending.toolName}"`;
  const cost =
    pending.estimatedCredits !== undefined &&
    !(pending.maximumCredits !== undefined && pending.pricingSummary)
      ? ` It uses about ${pending.estimatedCredits} credits.`
      : '';
  const summary = pending.pricingSummary ? ` ${pending.pricingSummary}` : '';
  return [
    `Genfeed needs your approval. ${action}?${cost}${summary}`,
    ...preview,
    'Accept to run it now, or decline to cancel it.',
  ].join('\n');
}

/**
 * Turn a pending-approval result into a prompt for the person, or null when
 * the result is not a pending approval or its arguments cannot be shown in
 * full (the call then keeps the review-inbox link).
 */
export async function promptForApproval(
  codec: RequestStateCodec<ApprovalPromptState>,
  ctx: ServerContext,
  call: { args: Record<string, unknown>; toolName: string },
  result: unknown,
): Promise<InputRequiredResult | null> {
  const review =
    isRecord(result) && isRecord(result._meta)
      ? result._meta[WORKFLOW_REVIEW_META_KEY]
      : undefined;
  const workflow =
    isRecord(review) &&
    typeof review.approvalId === 'string' &&
    typeof review.message === 'string'
      ? { approvalId: review.approvalId, message: review.message }
      : undefined;
  const pending = readPendingApproval(result);
  const approvalId = workflow?.approvalId ?? pending?.approvalId;
  if (!approvalId) return null;
  const message = workflow
    ? [
        workflow.message,
        'Accept to resume this run, decline to reject and stop it, or cancel to keep it waiting.',
      ].join('\n')
    : pending && approvalPromptMessage(pending, call.args);
  if (!message) return null;
  return inputRequired({
    inputRequests: {
      [APPROVAL_INPUT_KEY]: inputRequired.elicit({
        message,
        requestedSchema: { properties: {}, type: 'object' },
      }),
    },
    // The called name, which the retry repeats; the approval may record the
    // execution name a catalog call maps to.
    requestState: await codec.mint(
      {
        approvalId,
        ...(pending?.reviewDigest
          ? { reviewDigest: pending.reviewDigest }
          : {}),
        toolName: call.toolName,
      },
      ctx,
    ),
  });
}
