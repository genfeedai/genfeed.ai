import {
  describeAvatarVideoPricing,
  isMcpRelocationTool,
  isMcpRemovalTool,
  McpToolInputError,
} from '@genfeedai/actions';
import {
  McpApprovalStatus,
  YOUTUBE_APP_ONLY_ERROR_CODE,
  YOUTUBE_APP_ONLY_MESSAGE,
} from '@genfeedai/contracts';
import { PUBLISHING_PAYMENT_REQUIRED_CODE } from '@genfeedai/contracts/api-types/contracts/publishing-payment.contract';
import { X_POSTING_INSUFFICIENT_CREDITS_CODE } from '@genfeedai/contracts/api-types/contracts/x-posting-billing.contract';
import {
  APP_ROUTES,
  createBrandAppRoute,
  createOrganizationAppRoute,
  createOrganizationPlansRoute,
  createPublishingApprovalsRoute,
  createPublishingBatchRoute,
  getSettingsLandingPath,
} from '@genfeedai/contracts/constants';
import {
  buildReviewInboxItemId,
  type IReleasePolicyHold,
  type IScheduledReleaseBatchItemError,
  type IScheduledReleaseBatchPending,
} from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { getPublicAppUrl } from '@mcp/mcp/setup-page';
import type {
  McpApprovalResource,
  McpScheduleReview,
  McpScheduleReviewResult,
} from '@mcp/shared/interfaces/approval.interface';
import {
  type McpToolFieldError,
  readFieldErrors,
} from '@mcp/tools/mcp-tool-field-errors.util';
import { HttpException } from '@nestjs/common';
import { ZodError } from 'zod';
import {
  classifyMediaFailure,
  isProviderOutOfCredit,
} from './media-generation-failure';

const DIGITS_ONLY_PATTERN = /^\d+$/;
const VALIDATION_FAILED_ERROR_PATTERN = /validation failed/i;

export const MCP_ORGANIZATION_BOUND = 'mcp_organization_bound';

/**
 * One contract for MCP gating failures. Transport rejections (auth and the
 * RateLimitService window) put the same object on JSON-RPC `error.data`.
 * Tool results put it on `structuredContent`.
 */
export const MCP_TOOL_ERROR_CODES = [
  'unavailable_in_connector',
  'unauthorized',
  'plan_required',
  'insufficient_scope',
  'forbidden_role',
  'insufficient_credits',
  'provider_out_of_credit',
  'rate_limited',
  'validation_failed',
  'approval_pending',
  'approval_stale',
  'approval_not_run',
  'approval_card_expired',
  'scheduling_failed',
  'confirmation_required',
  'brand_required',
  'organization_required',
  'policy_check_unavailable',
  'publishing_held',
] as const;

type McpToolErrorCode = (typeof MCP_TOOL_ERROR_CODES)[number];

interface McpToolBrandOption {
  id: string;
  label: string;
}

interface McpToolOrganizationOption {
  brands: McpToolBrandOption[];
  id: string;
  label: string;
  slug: string;
}

export interface McpToolError {
  code: McpToolErrorCode;
  message: string;
  /** The caller's organizations, listed when a call on an all-organizations connection names none. */
  organizations?: McpToolOrganizationOption[];
  /** The caller's brands, listed when a generation call omits `brandId`. */
  brands?: McpToolBrandOption[];
  retryAfterSeconds?: number;
  nextStepUrl?: string;
  errors?: McpToolFieldError[];
  estimatedCredits?: number;
  maximumCredits?: number;
  /** Server wording for a usage ceiling or a variable price. */
  pricingSummary?: string;
  approvalId?: string;
  toolName?: string;
  approvalStatus?: string;
  canResolveApproval?: boolean;
  /** The approval card offers Approve: this connection can prove a card click (#9754). */
  canApproveInCard?: boolean;
  /** A scheduled release batch waiting for approval (#10134). */
  batch?: IScheduledReleaseBatchPending;
  /** Releases of a batch left out as invalid, by position in the request. */
  invalidReleases?: IScheduledReleaseBatchItemError[];
  /** Brand Policy holds the release would meet, stated before the person confirms. */
  policyHolds?: IReleasePolicyHold[];
  /** True when the brand Policy could not be checked, so a hold is still possible. */
  isPolicyCheckUnavailable?: true;
  /** Posts waiting on the review card before they are scheduled (#13003). */
  scheduleReview?: McpScheduleReviewResult;
}

/** What the first, unconfirmed call learned about the brand Policy. */
export type McpPolicyPreview =
  | {
      holds: IReleasePolicyHold[];
      kind: 'checked';
      /** Titles of the call's releases by position, to name a hold. */
      titles?: readonly (string | null)[];
    }
  | { kind: 'unavailable' };

export interface McpApprovalCostEstimate {
  estimatedCredits: number | null;
  maximumCredits?: number;
  pricingSummary?: string;
}

export interface McpToolErrorResult {
  content: Array<{ text: string; type: 'text' }>;
  isError: true;
  structuredContent: McpToolError;
}

export interface McpToolFailureSignals {
  domainCode?: string;
  message?: string;
  retryAfterSeconds?: number;
  status?: number;
  title?: string;
  /** The page where the refused organization pays, as the API names it. */
  upgradeUrl?: string;
  validationErrors?: McpToolFieldError[];
}

const PLAN_MESSAGE =
  /organization billing|subscription billing is not enabled|active subscription is required|paid plans?|plan limit|plan required|upgrade to (?:scale|enterprise|pro)\b/i;
const CREDIT_MESSAGE = /insufficient credits|not enough credits/i;
const RATE_MESSAGE = /rate limit|too many requests/i;
const AUTH_MESSAGE =
  /unauthorized|invalid token|bearer token required|authentication required|sign in again/i;
const REQUIRED_ARG_MESSAGE = /^([A-Za-z][A-Za-z0-9_]*) (?:is )?required\b/;

export class McpUpstreamError extends Error {
  readonly body: unknown;
  readonly retryAfterSeconds: number | undefined;
  readonly status: number | undefined;
  /** Set once the API client has logged this failure, so the tool layer logs it as a follow-up and not a second fault. */
  report: { causeCode?: string; invocationId: string } | undefined;

  constructor(
    message: string,
    details: {
      body?: unknown;
      retryAfterSeconds?: number;
      status?: number;
    },
  ) {
    super(message);
    this.name = 'McpUpstreamError';
    this.body = details.body;
    this.retryAfterSeconds = details.retryAfterSeconds;
    this.status = details.status;
  }
}

/** Status reads can be repeated safely. A submitted generation may still complete. */
export class McpGenerationTimeoutError extends McpUpstreamError {
  constructor(
    recovery: string,
    readonly isStatusRead: boolean,
  ) {
    super(recovery, { status: 408 });
  }
}

function appUrl(path: string): string {
  return `${getPublicAppUrl()}${path}`;
}

function nextStepUrl(code: McpToolErrorCode): string | undefined {
  switch (code) {
    case 'insufficient_credits':
      return appUrl(APP_ROUTES.SETTINGS.CREDITS);
    case 'plan_required':
      return appUrl(APP_ROUTES.SETTINGS.SUBSCRIPTION);
    case 'unauthorized':
      return appUrl(getSettingsLandingPath('organization/agent-connections'));
    default:
      return undefined;
  }
}

function compactToolError(error: McpToolError): McpToolError {
  return {
    code: error.code,
    message: error.message,
    ...(error.code === 'confirmation_required' && error.toolName
      ? { toolName: error.toolName }
      : {}),
    ...(error.approvalId
      ? {
          approvalId: error.approvalId,
          toolName: error.toolName,
          approvalStatus: error.approvalStatus,
          canResolveApproval: error.canResolveApproval,
          ...(error.canApproveInCard ? { canApproveInCard: true } : {}),
        }
      : {}),
    ...(error.brands ? { brands: error.brands } : {}),
    ...(error.organizations ? { organizations: error.organizations } : {}),
    ...(error.batch ? { batch: error.batch } : {}),
    ...(error.scheduleReview ? { scheduleReview: error.scheduleReview } : {}),
    ...(error.invalidReleases?.length
      ? { invalidReleases: error.invalidReleases }
      : {}),
    ...(error.policyHolds?.length ? { policyHolds: error.policyHolds } : {}),
    ...(error.isPolicyCheckUnavailable
      ? { isPolicyCheckUnavailable: true as const }
      : {}),
    ...(error.errors && error.errors.length > 0
      ? { errors: error.errors }
      : {}),
    ...(error.nextStepUrl ? { nextStepUrl: error.nextStepUrl } : {}),
    ...(error.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: error.retryAfterSeconds }
      : {}),
    ...(error.estimatedCredits !== undefined
      ? { estimatedCredits: error.estimatedCredits }
      : {}),
    ...(error.maximumCredits !== undefined
      ? { maximumCredits: error.maximumCredits }
      : {}),
    ...(error.pricingSummary ? { pricingSummary: error.pricingSummary } : {}),
  };
}

export function mcpToolErrorResult(error: McpToolError): McpToolErrorResult {
  const structuredContent = compactToolError(error);
  return {
    content: [
      {
        text: [
          error.errors?.length === 1
            ? `${error.errors[0].field}: ${error.message}`
            : error.message,
          ...(error.errors ?? [])
            .filter((entry) => entry.message !== error.message)
            .map((entry) => `${entry.field}: ${entry.message}`),
          error.retryAfterSeconds
            ? `Try again in ${error.retryAfterSeconds} seconds.`
            : '',
          error.nextStepUrl ? `Continue in Genfeed: ${error.nextStepUrl}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        type: 'text',
      },
    ],
    isError: true,
    structuredContent,
  };
}

export function mcpJsonRpcError(
  id: string | number | null,
  jsonRpcCode: number,
  error: McpToolError,
): {
  error: { code: number; data: McpToolError; message: string };
  id: string | number | null;
  jsonrpc: '2.0';
} {
  const data = compactToolError(error);
  return {
    error: {
      code: jsonRpcCode,
      data,
      message: data.message,
    },
    id,
    jsonrpc: '2.0',
  };
}

function approvalCostNote(estimate?: McpApprovalCostEstimate): string {
  if (!estimate) return '';
  if (estimate.maximumCredits !== undefined && estimate.pricingSummary)
    return ` ${estimate.pricingSummary}`;
  if (estimate.estimatedCredits !== null) {
    return ` Estimated cost: ${estimate.estimatedCredits} credits.${estimate.pricingSummary ? ` ${estimate.pricingSummary}` : ''}`;
  }
  return estimate.pricingSummary ? ` ${estimate.pricingSummary}` : '';
}

export function generateApprovalCostEstimate(
  approval: McpApprovalResource,
  args: Record<string, unknown>,
): McpApprovalCostEstimate {
  const quote = approval.generationQuote;
  const estimatedCredits =
    quote?.isAvailable === true &&
    typeof quote.credits === 'number' &&
    Number.isFinite(quote.credits) &&
    quote.credits >= 0 &&
    typeof quote.modelKey === 'string' &&
    quote.modelKey.trim()
      ? quote.credits
      : null;
  if (args.type === 'avatar')
    return {
      estimatedCredits,
      pricingSummary: quote?.pricingSummary ?? describeAvatarVideoPricing(),
    };
  if (
    estimatedCredits !== null &&
    quote?.maximumCredits !== undefined &&
    quote.pricingSummary
  )
    return {
      estimatedCredits,
      maximumCredits: quote.maximumCredits,
      pricingSummary: quote.pricingSummary,
    };
  return {
    estimatedCredits,
    pricingSummary:
      estimatedCredits === null
        ? 'A model-specific credit quote is unavailable. Request fresh consent with a supported model and complete settings.'
        : undefined,
  };
}

/**
 * A publishing call that has not been confirmed yet. Nothing ran and no approval was
 * queued: the agent shows the person what will go out, and repeats the call with
 * `confirmed: true` once they agree in the conversation.
 */
export function confirmationRequiredToolResult(
  toolName: string,
  invalidReleases?: IScheduledReleaseBatchItemError[],
  policy?: McpPolicyPreview,
): McpToolErrorResult {
  if (toolName === 'edit_published_post') {
    return mcpToolErrorResult({
      code: 'confirmation_required',
      toolName,
      message:
        'Nothing was changed. Show the person the post, the exact new text or title, and whether this edits the live copy on the social network or only updates Genfeed’s stored copy (localOnly), then ask them to confirm in this conversation. ' +
        'Only after they agree, repeat this same call with confirmed set to true. Never set confirmed on your own.',
    });
  }
  if (isMcpRemovalTool(toolName)) {
    return mcpToolErrorResult({
      code: 'confirmation_required',
      toolName,
      message:
        'Nothing was deleted. Tell the person exactly what will be deleted (the post and its channel and state, and the media) and whether it is also deleted on the social network (deleteOnPlatform) or stays live there, then ask them to confirm in this conversation. ' +
        'Only after they agree, repeat this same call with confirmed set to true. Never set confirmed on your own.',
    });
  }
  if (isMcpRelocationTool(toolName)) {
    return mcpToolErrorResult({
      code: 'confirmation_required',
      toolName,
      message:
        'Nothing was moved. Tell the person exactly which assets move and to which brand and organization, that a folder or tag the target brand cannot see is let go, and that an asset a post uses stays where it is, then ask them to confirm in this conversation. ' +
        'Only after they agree, repeat this same call with confirmed set to true. Never set confirmed on your own.',
    });
  }
  const left = invalidReleases?.length
    ? ` ${invalidReleases.length} invalid ${invalidReleases.length === 1 ? 'release was' : 'releases were'} left out; see invalidReleases.`
    : '';
  return mcpToolErrorResult({
    code: 'confirmation_required',
    toolName,
    ...(invalidReleases?.length ? { invalidReleases } : {}),
    ...(policy?.kind === 'checked' && policy.holds.length > 0
      ? { policyHolds: policy.holds }
      : {}),
    ...(policy?.kind === 'unavailable'
      ? { isPolicyCheckUnavailable: true as const }
      : {}),
    message:
      'Nothing was published or changed. Show the person exactly what will go out (text, media, channels, account, time) and ask them to confirm in this conversation. ' +
      'Only after they agree, repeat this same call with confirmed set to true. Never set confirmed on your own.' +
      left +
      policyMessage(policy),
  });
}

/** Names a hold by the release and channel it concerns. */
function holdLabel(
  hold: IReleasePolicyHold,
  titles: readonly (string | null)[] | undefined,
): string {
  const title = hold.index === undefined ? null : titles?.[hold.index];
  const channel = hold.platform || 'the channel';
  return title ? `"${title}" on ${channel}` : channel;
}

/**
 * What the brand Policy would do to this call, in the confirmation message the
 * agent reads before it asks, so the person's yes is an informed one. A hold
 * their yes clears is named as the review it asks for; one it does not clear is
 * named as staying held.
 */
function policyMessage(
  policy: McpPolicyPreview | undefined,
  isCardReview = false,
): string {
  if (!policy) return '';
  if (policy.kind === 'unavailable') {
    return (
      ' The brand Policy could not be checked just now, so this may still be held for review. ' +
      (isCardReview
        ? 'Tell the person that before they decide.'
        : 'Tell the person that when you ask them to confirm.')
    );
  }
  const lines = (isCleared: boolean): string[] => [
    ...new Set(
      policy.holds
        .filter(
          (hold) =>
            (hold.isClearedByConfirmation ||
              (isCardReview && hold.rule === 'member_approval_required')) ===
            isCleared,
        )
        .map((hold) => `- ${holdLabel(hold, policy.titles)}: ${hold.detail}`),
    ),
  ];
  const review = lines(true);
  const stays = lines(false);
  return [
    review.length > 0
      ? '\n\nThe brand Policy asks for a review of this before it publishes:\n' +
        review.join('\n') +
        (isCardReview
          ? '\nThe review card shows these. Approving on the card counts as that review and releases the hold.'
          : '\nTell the person which of these apply when you ask them to confirm. Their yes in this conversation counts as that review and releases the hold.')
      : '',
    stays.length > 0
      ? `\n\nThe brand Policy will keep this held even after they ${isCardReview ? 'approve on the card' : 'confirm'}, until a member approves it in the app:\n` +
        stays.join('\n') +
        '\nTell the person that before they decide. Do not repeat the call expecting it to go out.'
      : '',
  ].join('');
}

export function approvalPendingToolResult(
  approval: McpApprovalResource,
  estimate?: McpApprovalCostEstimate,
  canResolveApproval = false,
  batch?: IScheduledReleaseBatchPending,
  canApproveInCard = false,
): McpToolErrorResult {
  // A batch opens on its own review page, where every post is read in full.
  const reviewPath = batch
    ? createPublishingBatchRoute(approval.id)
    : createPublishingApprovalsRoute({
        approval: buildReviewInboxItemId({
          approvalId: approval.id,
          kind: 'mcp_approval',
        }),
      });
  const result = mcpToolErrorResult({
    code: 'approval_pending',
    approvalId: approval.id,
    toolName: approval.toolName,
    approvalStatus: approval.status,
    canResolveApproval,
    ...(canApproveInCard ? { canApproveInCard } : {}),
    ...(batch ? { batch } : {}),
    ...(batch?.invalid.length ? { invalidReleases: batch.invalid } : {}),
    ...(estimate?.estimatedCredits !== null &&
    estimate?.estimatedCredits !== undefined
      ? { estimatedCredits: estimate.estimatedCredits }
      : {}),
    ...(estimate?.maximumCredits !== undefined
      ? { maximumCredits: estimate.maximumCredits }
      : {}),
    ...(estimate?.pricingSummary
      ? { pricingSummary: estimate.pricingSummary }
      : {}),
    message: batch
      ? batchPendingMessage(batch)
      : `This action requires approval before it runs. ` +
        'Review the pending action in Genfeed before continuing.' +
        (canResolveApproval
          ? ' You can also approve or decline it here.'
          : '') +
        approvalCostNote(estimate),
    // A batch is read and approved on its own page, so its text links that page
    // directly: the general queue would leave the person to find the week.
    nextStepUrl: approvalsUrl(
      approval,
      batch ? reviewPath : createPublishingApprovalsRoute(),
    ),
  });
  // Display text of any other approval stays free of ids; the structured link
  // opens this exact approval in the Genfeed review inbox (#7340).
  return {
    ...result,
    structuredContent: {
      ...result.structuredContent,
      nextStepUrl: approvalsUrl(approval, reviewPath),
    },
  };
}

/**
 * Whether a result says that nothing ran because a person has yet to approve
 * it. `/mcp/chatgpt` sends such a result without the error mark, so whatever
 * tells done from not done asks this as well as `isError`.
 */
export function isWaitingForApproval(result: unknown): boolean {
  if (!isRecord(result) || !isRecord(result.structuredContent)) return false;
  const { approvalId, approvalStatus, code } = result.structuredContent;
  return (
    code === 'approval_pending' &&
    Boolean(approvalId) &&
    approvalStatus === McpApprovalStatus.PENDING
  );
}

/**
 * Posts waiting on the review card before anything is scheduled (#13003). The
 * card shows every post in full and its policy holds; the person approves,
 * asks for changes or rejects there. The agent waits, and keeps the explicit
 * in-conversation confirmation only for a person whose client shows no card.
 */
export function scheduleReviewPendingToolResult(
  approval: McpApprovalResource,
  review: McpScheduleReview,
  policy: McpPolicyPreview | undefined,
  options: {
    canResolveApproval?: boolean;
    /** False for YouTube: only the member's Approve counts, never a yes in chat. */
    canConfirmInConversation?: boolean;
  } = {},
): McpToolErrorResult {
  const { canConfirmInConversation = true, canResolveApproval = false } =
    options;
  const reviewPath = review.isBatch
    ? createPublishingBatchRoute(approval.id)
    : createPublishingApprovalsRoute({
        approval: buildReviewInboxItemId({
          approvalId: approval.id,
          kind: 'mcp_approval',
        }),
      });
  const scheduleReview: McpScheduleReviewResult = {
    details: review.details,
    isBatch: review.isBatch,
    ...(policy?.kind === 'checked' && policy.holds.length > 0
      ? { policyHolds: policy.holds }
      : {}),
    ...(policy?.kind === 'unavailable'
      ? { isPolicyCheckUnavailable: true }
      : {}),
  };
  const { total } = review.batch;
  const posts = `${total} ${total === 1 ? 'post' : 'posts'}`;
  const left = review.batch.invalid.length
    ? ` ${review.batch.invalid.length} invalid ${review.batch.invalid.length === 1 ? 'release was' : 'releases were'} left out; see invalidReleases.`
    : '';
  const result = mcpToolErrorResult({
    code: 'approval_pending',
    approvalId: approval.id,
    toolName: approval.toolName,
    approvalStatus: approval.status,
    canResolveApproval,
    canApproveInCard: true,
    batch: review.batch,
    scheduleReview,
    ...(review.batch.invalid.length
      ? { invalidReleases: review.batch.invalid }
      : {}),
    message:
      `Nothing is scheduled yet. The person now sees a review card with the ${posts} in full (media in order, caption, account, time) and decides there: Approve & schedule, Request changes or Reject. ` +
      'Wait for their decision and do not call this again meanwhile. If they ask for changes, revise the posts with them and call again: a new card replaces this one. ' +
      (canConfirmInConversation
        ? 'If they say they cannot see the card, show them exactly what will go out and, only after they agree in this conversation, repeat this call with confirmed set to true. Never set confirmed on your own.'
        : 'This goes to YouTube, so only their Approve on the card or in Genfeed at nextStepUrl schedules it; a yes in this conversation does not.') +
      left +
      policyMessage(policy, true),
    // As for any approval, the display text of one release stays free of ids.
    nextStepUrl: approvalsUrl(
      approval,
      review.isBatch ? reviewPath : createPublishingApprovalsRoute(),
    ),
  });
  return {
    ...result,
    structuredContent: {
      ...result.structuredContent,
      nextStepUrl: approvalsUrl(approval, reviewPath),
    },
  };
}

function batchPendingMessage(batch: IScheduledReleaseBatchPending): string {
  const left = batch.invalid.length
    ? ` ${batch.invalid.length} invalid ${batch.invalid.length === 1 ? 'release was' : 'releases were'} left out; see invalidReleases.`
    : '';
  return batch.isApprovableHere
    ? `${batch.total} ${batch.total === 1 ? 'post is' : 'posts are'} waiting for approval and nothing is scheduled yet. Approve them in the chat or in Genfeed.${left}`
    : `${batch.total} posts are waiting for approval and nothing is scheduled yet. Open the review link, read every post and approve once: Genfeed then schedules all of them, and you do not need to call again.${left}`;
}

/**
 * A review-inbox path under the organization and brand the approval belongs to
 * (#9646). Without an organization slug the link falls back to the unscoped
 * path, which the app resolves to the member's default workspace.
 */
function approvalsUrl(approval: McpApprovalResource, path: string): string {
  if (!approval.organizationSlug) {
    return appUrl(path);
  }
  return appUrl(
    approval.brandSlug
      ? createBrandAppRoute(approval.organizationSlug, approval.brandSlug, path)
      : createOrganizationAppRoute(approval.organizationSlug, path),
  );
}

function headerValue(headers: unknown, name: string): string | undefined {
  if (!isRecord(headers)) return undefined;
  if (typeof headers.get === 'function') {
    const value = (headers.get as (header: string) => unknown)(name);
    return typeof value === 'string' ? value : undefined;
  }
  const raw = headers[name] ?? headers[name.toLowerCase()];
  return typeof raw === 'string' ? raw : undefined;
}

function readRetryAfterSeconds(headers: unknown): number | undefined {
  const raw = headerValue(headers, 'retry-after');
  if (!raw || !DIGITS_ONLY_PATTERN.test(raw)) return undefined;
  const seconds = Number(raw);
  return seconds > 0 ? seconds : undefined;
}

function readBodySignals(body: unknown): Partial<McpToolFailureSignals> {
  if (!isRecord(body)) return {};
  const domainCode = typeof body.code === 'string' ? body.code : undefined;
  const title = typeof body.title === 'string' ? body.title : undefined;
  const message =
    typeof body.detail === 'string'
      ? body.detail
      : typeof body.message === 'string'
        ? body.message
        : undefined;
  const directErrors = [
    ...readFieldErrors(body.validationErrors),
    ...readFieldErrors(body.errors),
  ];
  const members = Array.isArray(body.errors) ? body.errors : [];
  const first = members.find(isRecord);
  const memberCode =
    first &&
    typeof first.code === 'string' &&
    !DIGITS_ONLY_PATTERN.test(first.code)
      ? first.code
      : first &&
          isRecord(first.meta) &&
          typeof first.meta.domainCode === 'string'
        ? first.meta.domainCode
        : undefined;
  const memberTitle =
    first && typeof first.title === 'string' ? first.title : undefined;
  const memberDetail =
    first && typeof first.detail === 'string' ? first.detail : undefined;
  const memberErrors = [
    ...readFieldErrors(
      first && isRecord(first.meta) ? first.meta.validationErrors : undefined,
    ),
    ...readFieldErrors(body.errors),
  ];
  const meta = [body.meta, first?.meta].find(isRecord);
  return {
    domainCode: domainCode ?? memberCode,
    message: message ?? memberDetail,
    title: title ?? memberTitle,
    upgradeUrl:
      typeof meta?.upgradeUrl === 'string' ? meta.upgradeUrl : undefined,
    validationErrors: directErrors.length > 0 ? directErrors : memberErrors,
  };
}

function readHttpExceptionSignals(
  error: HttpException,
): Partial<McpToolFailureSignals> {
  const response = error.getResponse();
  if (typeof response === 'string') {
    return { message: response, status: error.getStatus() };
  }
  return {
    ...readBodySignals(response),
    status: error.getStatus(),
  };
}

function readMcpToolFailureSignals(error: unknown): McpToolFailureSignals {
  if (error instanceof ZodError) {
    return {
      domainCode: 'VALIDATION_FAILED',
      status: 400,
      validationErrors: error.issues.map((issue) => ({
        field: issue.path.map(String).join('.') || 'request',
        message: issue.message,
      })),
    };
  }
  if (error instanceof McpToolInputError) {
    return {
      domainCode: 'VALIDATION_FAILED',
      message: error.message,
      status: 400,
      validationErrors: [{ field: error.field, message: error.message }],
    };
  }
  if (typeof error === 'string') {
    return { message: error };
  }
  if (error instanceof McpUpstreamError) {
    const body = readBodySignals(error.body);
    return {
      ...body,
      message: body.message ?? error.message,
      retryAfterSeconds: error.retryAfterSeconds,
      status: error.status,
    };
  }
  if (error instanceof HttpException) {
    return readHttpExceptionSignals(error);
  }
  if (isRecord(error) && isRecord(error.response)) {
    const body = readBodySignals(error.response.data);
    const status =
      typeof error.response.status === 'number'
        ? error.response.status
        : undefined;
    const message =
      body.message ??
      (typeof error.message === 'string' ? error.message : undefined);
    return {
      ...body,
      message,
      retryAfterSeconds: readRetryAfterSeconds(error.response.headers),
      status,
    };
  }
  if (error instanceof Error) {
    return { message: error.message };
  }
  return { message: 'Tool execution failed' };
}

function positiveSeconds(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.ceil(value);
}

export function classifyMcpToolFailure(
  signals: McpToolFailureSignals,
): McpToolError | null {
  const message = signals.message?.trim() ?? '';
  const title = signals.title?.trim() ?? '';
  const text = `${title} ${message}`.trim();
  const domainCode = signals.domainCode;
  const validationErrors = signals.validationErrors ?? [];
  const status = signals.status;

  // YouTube is available only in the Genfeed app: the call is refused for
  // good, never queued for an approval, and the person is sent to the app.
  if (domainCode === YOUTUBE_APP_ONLY_ERROR_CODE) {
    return compactToolError({
      code: 'unavailable_in_connector',
      message: YOUTUBE_APP_ONLY_MESSAGE,
      nextStepUrl: appUrl('/'),
    });
  }

  if (domainCode === 'brand_policy_check_unavailable') {
    return compactToolError({
      code: 'policy_check_unavailable',
      message:
        'The brand Policy check is unavailable and publishing is held. Resume the existing release to check again; do not create another release. A member can also review it in Genfeed.',
    });
  }

  if (domainCode === MEMBER_APPROVAL_REQUIRED_CODE) {
    return compactToolError({
      code: 'publishing_held',
      message:
        'This brand requires a person to approve every post, and a yes reported by an agent does not count. Nothing was published. If this created a release, it is paused: ask the person to open it in Genfeed and approve it there. Do not create another release.',
    });
  }

  if (
    domainCode === 'brand_policy_held' ||
    domainCode === 'branded_receipt_held'
  ) {
    return compactToolError({
      code: 'publishing_held',
      message:
        'Publishing is held by the brand Policy or generation review. A member must review the existing release in Genfeed before it can publish. If the post is paused, its page lists why it was held under Needs you, with an Approve and schedule button. If the post is back to a draft, it has no such button: the member opens the post and schedules it again from there. Do not create another release.',
    });
  }

  if (
    validationErrors.length > 0 ||
    domainCode === 'VALIDATION_FAILED' ||
    (status === 400 && VALIDATION_FAILED_ERROR_PATTERN.test(text))
  ) {
    return compactToolError({
      code: 'validation_failed',
      errors:
        validationErrors.length > 0
          ? validationErrors
          : [{ field: 'request', message: message || 'Validation failed' }],
      message:
        validationErrors.length === 1
          ? validationErrors[0].message
          : 'Validation failed',
    });
  }

  const mediaFailure = classifyMediaFailure(title, message);
  if (mediaFailure) return compactToolError(mediaFailure);

  // Cloud has no free tier: an organization that never paid cannot schedule
  // or publish. A plan or a credit pack fixes it, so the plans page is the
  // next step, not the credits page.
  if (domainCode === PUBLISHING_PAYMENT_REQUIRED_CODE) {
    return compactToolError({
      code: 'plan_required',
      message:
        message ||
        'Publishing and scheduling start with your first payment. Pay $5 to start: it buys $10 of credits.',
      nextStepUrl: signals.upgradeUrl,
    });
  }

  // Posting to X is refused on the request, so an agent learns it before it
  // reports a post as sent. Credits fix both refusals (never paid, or not
  // enough for the post), so both are insufficient_credits with the credits
  // page as the next step.
  if (
    domainCode === 'INSUFFICIENT_CREDITS' ||
    domainCode === X_POSTING_INSUFFICIENT_CREDITS_CODE ||
    status === 402 ||
    CREDIT_MESSAGE.test(text)
  ) {
    return compactToolError({
      code: 'insufficient_credits',
      message: message || 'Not enough credits to run this tool.',
      nextStepUrl: nextStepUrl('insufficient_credits'),
    });
  }

  if (domainCode === 'PLAN_LIMIT_EXCEEDED' || PLAN_MESSAGE.test(text)) {
    return compactToolError({
      code: 'plan_required',
      message: message || 'A paid plan is required for this tool.',
      nextStepUrl: nextStepUrl('plan_required'),
    });
  }

  if (status === 429 || RATE_MESSAGE.test(text)) {
    const retryAfterSeconds = positiveSeconds(signals.retryAfterSeconds);
    return compactToolError({
      code: 'rate_limited',
      message:
        message ||
        (retryAfterSeconds
          ? `Rate limit exceeded. Retry after ${retryAfterSeconds}s.`
          : 'Rate limit exceeded.'),
      ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
    });
  }

  if (
    domainCode === MCP_ORGANIZATION_BOUND ||
    status === 401 ||
    AUTH_MESSAGE.test(text)
  ) {
    return compactToolError({
      code: 'unauthorized',
      message: message || 'Authorization required.',
      nextStepUrl: nextStepUrl('unauthorized'),
    });
  }

  const required = REQUIRED_ARG_MESSAGE.exec(message);
  if (required) {
    return compactToolError({
      code: 'validation_failed',
      errors: [{ field: required[1], message }],
      message,
    });
  }

  if (status !== undefined && status >= 500) {
    return null;
  }

  return null;
}

/**
 * True when the caller caused the failure and the server did not: the
 * classifier names it (bad input, rate limit, plan), or the upstream API
 * refused it with a 4xx. The caller is told; it is not a server fault.
 */
export function isMcpToolRefusal(error: unknown): boolean {
  const signals = readMcpToolFailureSignals(error);
  if (classifyMcpToolFailure(signals)) return true;
  return (
    signals.status !== undefined &&
    signals.status >= 400 &&
    signals.status < 500
  );
}

/** The code the API answers a YouTube call with when no member approved it. */
const YOUTUBE_APPROVAL_REQUIRED_CODE = 'youtube_member_approval_required';

/** The code the API answers with when the brand requires a person's approval. */
const MEMBER_APPROVAL_REQUIRED_CODE = 'member_approval_required';

/**
 * Whether the API refused this call only because no member approved it, for
 * YouTube or for a brand that requires it, so the call can be queued for the
 * member's approval. A refused create already left a paused release for that
 * brand, so queueing it would schedule the posts twice: only a call on an
 * existing release is queued.
 */
export function isMemberApprovalQueueable(
  error: unknown,
  name: string,
): boolean {
  const { domainCode } = readMcpToolFailureSignals(error);
  return (
    domainCode === YOUTUBE_APPROVAL_REQUIRED_CODE ||
    (domainCode === MEMBER_APPROVAL_REQUIRED_CODE &&
      name === 'control_scheduled_release')
  );
}

/**
 * Whether the API refused this call for credits: an empty wallet, or a spend
 * that is more than the wallet holds. A new organization that never paid has an
 * empty wallet, so this is how its first refused generation shows.
 */
export function isInsufficientCreditsFailure(error: unknown): boolean {
  const signals = readMcpToolFailureSignals(error);
  if (isProviderOutOfCredit(signals.title, signals.message)) return false;
  const { domainCode, message, status } = signals;
  return (
    domainCode === 'INSUFFICIENT_CREDITS' ||
    status === 402 ||
    CREDIT_MESSAGE.test(message ?? '')
  );
}

/**
 * The refusal a generating tool gives an organization that never paid: the
 * first payment starts the first posts, so the agent hands over its link.
 */
export function firstPaymentRequiredToolResult(
  organizationSlug: string,
): McpToolErrorResult {
  return mcpToolErrorResult({
    code: 'insufficient_credits',
    message:
      'This needs credits, and this organization has not made its first payment yet. Pay $5 (it buys $10 of credits), then ask again: your first X, Instagram and LinkedIn posts are written with those credits.',
    nextStepUrl: appUrl(createOrganizationPlansRoute(organizationSlug)),
  });
}

export function toMcpToolErrorResult(
  error: unknown,
): McpToolErrorResult | null {
  const classified = classifyMcpToolFailure(readMcpToolFailureSignals(error));
  return classified ? mcpToolErrorResult(classified) : null;
}
