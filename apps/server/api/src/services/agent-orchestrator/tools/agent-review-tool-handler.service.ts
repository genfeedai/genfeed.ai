import { ReviewInboxService } from '@api/collections/review-inbox/services/review-inbox.service';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import {
  normalizeReviewDecision,
  ReviewDecision,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import { createPublishingApprovalsRoute } from '@genfeedai/contracts/constants';
import type {
  AgentSummaryItem,
  AgentToolResult,
  AgentUiAction,
  IReviewInboxItem,
} from '@genfeedai/contracts/interfaces';
import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

const TURBO_RUN_ID_LABEL_PATTERN = /^turboRun\s*id\s*/i;
const LEADING_ID_PUNCTUATION_PATTERN = /^[:#\s-]+/;
/** A card names what waits; the page shows the whole text. */
const REVIEW_TITLE_MAX_LENGTH = 280;

/** Rows one card shows; its link opens the rest. */
const CARD_ITEMS = 5;

function countPosts(count: number): string {
  return `${count} ${count === 1 ? 'post' : 'posts'}`;
}

/** Where a post of a batch stands, in the words the review page uses. */
function reviewStateLabel(decision: ReviewDecision, status: unknown): string {
  if (decision === ReviewDecision.APPROVED) return 'Approved';
  if (decision === ReviewDecision.REQUEST_CHANGES) return 'Changes requested';
  if (decision === ReviewDecision.REJECTED) return 'Rejected';
  if (status === TurboRunItemStatus.COMPLETED) return 'Ready for review';
  if (status === TurboRunItemStatus.FAILED) return 'Failed';
  if (status === TurboRunItemStatus.SKIPPED) return 'Skipped';
  return 'Being made';
}

/** A post waiting for review as one row, with the link that opens it there. */
function toReviewSummaryItem(post: {
  caption: unknown;
  format: unknown;
  id: string;
  mediaUrl: unknown;
  platform: unknown;
  state?: string;
  turboRunId: string;
}): AgentSummaryItem {
  const format = typeof post.format === 'string' ? post.format : '';
  const caption =
    typeof post.caption === 'string' ? stripHtmlToPlainText(post.caption) : '';
  return {
    details: [
      ...(format
        ? [`${format.charAt(0).toUpperCase()}${format.slice(1)}`]
        : []),
      ...(post.state ? [post.state] : []),
    ],
    href: createPublishingApprovalsRoute({
      item: post.id,
      run: post.turboRunId,
    }),
    id: post.id,
    ...(typeof post.mediaUrl === 'string' && post.mediaUrl
      ? { imageUrl: post.mediaUrl }
      : {}),
    ...(typeof post.platform === 'string' && post.platform
      ? { platform: post.platform }
      : {}),
    title: caption.slice(0, REVIEW_TITLE_MAX_LENGTH) || 'No caption yet',
  };
}

/**
 * Review-queue tools (`get_review_queue`, `review_turbo_items`).
 * Extracted from AgentToolExecutorService per #519.
 */
@Traced()
@Injectable()
export class AgentReviewToolHandler {
  constructor(
    @Optional()
    private readonly turboRunService?: TurboRunService,
    @Optional()
    private readonly reviewInbox?: ReviewInboxService,
  ) {}

  async listReviewQueue(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.turboRunService) {
      return {
        creditsUsed: 0,
        error: 'Batch generation service not available',
        success: false,
      };
    }

    const rawTurboRunId = params.turboRunId;
    const turboRunId = this.normalizeTurboRunIdParam(rawTurboRunId);
    const limit =
      typeof params.limit === 'number' && Number.isFinite(params.limit)
        ? Math.max(1, Math.min(params.limit, 50))
        : 20;

    // Models often pass placeholders ("pending", "all", "null", empty) when the
    // operator asks for "the review queue" without a batch. Never hard-fail the
    // run — fall through to the brand/org review inbox instead.
    const hadInvalidTurboRunId =
      rawTurboRunId != null &&
      !(typeof rawTurboRunId === 'string' && rawTurboRunId.trim() === '') &&
      !turboRunId;

    if (turboRunId) {
      return this.listReviewQueueForTurboRun(turboRunId, params, ctx, limit);
    }

    return this.listReviewInbox(ctx, limit, hadInvalidTurboRunId);
  }

  private async listReviewQueueForTurboRun(
    turboRunId: string,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
    limit: number,
  ): Promise<AgentToolResult> {
    if (!this.turboRunService) {
      return {
        creditsUsed: 0,
        error: 'Batch generation service not available',
        success: false,
      };
    }

    const turboRun = await this.turboRunService.getTurboRun(
      turboRunId,
      ctx.organizationId,
    );

    if (!turboRun) {
      return {
        creditsUsed: 0,
        error: `Batch ${turboRunId} not found`,
        success: false,
      };
    }

    const statusFilter = params.status as string | undefined;
    let items = turboRun.items || [];

    if (statusFilter) {
      items = items.filter(
        (item: unknown) =>
          (item as Record<string, unknown>).status === statusFilter,
      );
    }

    const visibleItems = items.slice(0, limit).map((item) => {
      const reviewItem = item as unknown as Record<string, unknown>;
      return {
        caption: reviewItem.caption,
        format: reviewItem.format,
        id: String(reviewItem.id),
        mediaUrl: reviewItem.mediaUrl,
        platform: reviewItem.platform,
        reviewDecision: normalizeReviewDecision(reviewItem.reviewDecision),
        scheduledDate: reviewItem.scheduledDate,
        status: reviewItem.status,
      };
    });

    let approvedCount = 0;
    let changesRequestedCount = 0;
    let pendingCount = 0;
    let readyCount = 0;
    for (const item of items) {
      const decision = normalizeReviewDecision(item.reviewDecision);
      if (decision === ReviewDecision.APPROVED) {
        approvedCount += 1;
      } else if (decision === ReviewDecision.REQUEST_CHANGES) {
        changesRequestedCount += 1;
      } else if (decision === ReviewDecision.UNSET) {
        if (item.status === TurboRunItemStatus.COMPLETED) {
          readyCount += 1;
        } else if (
          item.status === TurboRunItemStatus.PENDING ||
          item.status === TurboRunItemStatus.PROCESSING
        ) {
          pendingCount += 1;
        }
      }
    }
    const summaryText =
      visibleItems.length === 0
        ? 'No post in this batch matches.'
        : `${countPosts(items.length)} in this batch, ${readyCount} ready for review.`;

    return {
      creditsUsed: 0,
      data: {
        approvedCount,
        turboRunId: String(turboRun.id),
        turboRunStatus: turboRun.status,
        changesRequestedCount,
        items: visibleItems,
        pendingCount,
        readyCount,
        totalCount: turboRun.totalCount,
      },
      nextActions: [
        {
          id: `review-queue-${String(turboRun.id)}`,
          items: visibleItems.slice(0, CARD_ITEMS).map((item) =>
            toReviewSummaryItem({
              caption: item.caption,
              format: item.format,
              id: item.id,
              mediaUrl: item.mediaUrl,
              platform: item.platform,
              state: reviewStateLabel(item.reviewDecision, item.status),
              turboRunId: String(turboRun.id),
            }),
          ),
          primaryCta: {
            href: createPublishingApprovalsRoute({
              run: String(turboRun.id),
              filter: 'ready',
            }),
            label: 'Open reviews',
          },
          status: 'completed',
          summaryText,
          title: 'Posts to review',
          type: 'completion_summary_card',
        },
      ],
      success: true,
    };
  }

  private async listReviewInbox(
    ctx: ToolExecutionContext,
    limit: number,
    hadInvalidTurboRunId: boolean,
  ): Promise<AgentToolResult> {
    if (!this.turboRunService) {
      return {
        creditsUsed: 0,
        error: 'Batch generation service not available',
        success: false,
      };
    }

    const [inbox, reviewGates] = await Promise.all([
      this.turboRunService.getReviewInboxSummary(
        ctx.organizationId,
        ctx.brandId,
        limit,
      ),
      this.listDecidableReviewGates(ctx, limit),
    ]);

    const recentItems = inbox.recentItems ?? [];
    const readyCount = inbox.readyCount ?? 0;
    const pendingCount = inbox.pendingCount ?? 0;
    const gateSummary =
      reviewGates.length > 0
        ? ` ${reviewGates.length} workflow ${reviewGates.length === 1 ? 'run waits' : 'runs wait'} for a decision.`
        : '';
    const summaryText =
      readyCount === 0 && pendingCount === 0 && reviewGates.length === 0
        ? 'Nothing is waiting for review right now.'
        : `${countPosts(readyCount)} ready for review${pendingCount > 0 ? ` and ${pendingCount} still being made` : ''}.${gateSummary}`;

    return {
      creditsUsed: 0,
      data: {
        approvedCount: inbox.approvedCount,
        changesRequestedCount: inbox.changesRequestedCount,
        ...(hadInvalidTurboRunId
          ? {
              note: 'That Turbo run id was not valid, so this is the full queue.',
            }
          : {}),
        pendingCount,
        readyCount,
        recentItems: recentItems.map((item) => ({
          turboRunId: item.turboRunId,
          format: item.format,
          id: item.id,
          mediaUrl: item.mediaUrl,
          platform: item.platform,
          postId: item.postId,
          reviewDecision: item.reviewDecision,
          status: item.status,
          summary: item.summary,
        })),
        rejectedCount: inbox.rejectedCount,
        reviewGateCount: reviewGates.length,
        scope: ctx.brandId ? 'brand' : 'organization',
      },
      nextActions: [
        ...this.buildReviewGateCard(ctx, reviewGates),
        {
          id: `review-inbox-${ctx.brandId ?? ctx.organizationId}`,
          items: recentItems.slice(0, CARD_ITEMS).map((item) =>
            toReviewSummaryItem({
              caption: item.summary,
              format: item.format,
              id: item.id,
              mediaUrl: item.mediaUrl,
              platform: item.platform,
              turboRunId: item.turboRunId,
            }),
          ),
          primaryCta: {
            href: createPublishingApprovalsRoute({ filter: 'ready' }),
            label: 'Open reviews',
          },
          status: 'completed',
          summaryText,
          title: 'Posts to review',
          type: 'completion_summary_card',
        },
      ],
      success: true,
    };
  }

  /**
   * Workflow review gates this member may decide, for the chat's review gate
   * card. Never fails the inbox listing: without them the card is skipped.
   */
  private async listDecidableReviewGates(
    ctx: ToolExecutionContext,
    limit: number,
  ): Promise<IReviewInboxItem[]> {
    if (!this.reviewInbox) return [];
    try {
      const gates = await this.reviewInbox.listPendingReviewGatesForMember({
        brandId: ctx.brandId,
        organizationId: ctx.organizationId,
        userId: ctx.userId,
      });
      return gates.slice(0, limit);
    } catch {
      return [];
    }
  }

  private buildReviewGateCard(
    ctx: ToolExecutionContext,
    gates: IReviewInboxItem[],
  ): AgentUiAction[] {
    if (gates.length === 0) return [];
    return [
      {
        description:
          'Approve to let each run continue, or reject to stop it. Every decision resolves the gate once.',
        id: `review-gates-${ctx.brandId ?? ctx.organizationId}`,
        items: gates.map((gate) => ({
          id: gate.id,
          previewUrl: gate.preview.mediaUrl ?? undefined,
          title: (gate.preview.caption ?? gate.actionSummary).slice(
            0,
            REVIEW_TITLE_MAX_LENGTH,
          ),
          type: [gate.sourceLabel, gate.brandLabel]
            .filter((value): value is string => Boolean(value))
            .join(' · '),
        })),
        title: 'Workflow review gates',
        type: 'review_gate_card',
      },
    ];
  }

  async reviewTurboItems(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.turboRunService) {
      return {
        creditsUsed: 0,
        error: 'Batch generation service not available',
        success: false,
      };
    }

    const turboRunId = this.normalizeTurboRunIdParam(params.turboRunId);
    const itemIds = params.itemIds as string[];
    const action = params.action as string;

    if (!turboRunId || !itemIds?.length || !action) {
      return {
        creditsUsed: 0,
        error: 'turboRunId, itemIds, and action are required',
        success: false,
      };
    }

    if (action === 'approve') {
      return {
        creditsUsed: 0,
        error:
          'Model and conversation actions cannot grant publish approval. Use the typed review control.',
        nextActions: [
          {
            id: `review-queue-approval-${turboRunId}`,
            primaryCta: {
              href: createPublishingApprovalsRoute({
                run: turboRunId,
                filter: 'ready',
              }),
              label: 'Review exact versions',
            },
            status: 'pending',
            summaryText:
              'Approval requires the authenticated version-bound review control.',
            title: 'Publish approval required',
            type: 'completion_summary_card',
          },
        ],
        success: false,
      };
    }

    await this.turboRunService.rejectItems(
      turboRunId,
      itemIds,
      ctx.organizationId,
    );

    return {
      creditsUsed: 1,
      data: {
        action,
        turboRunId,
        itemCount: itemIds.length,
      },
      success: true,
    };
  }

  private normalizeTurboRunIdParam(value: unknown): string | undefined {
    if (typeof value !== 'string') {
      return undefined;
    }

    const normalized = value
      .trim()
      .replace(TURBO_RUN_ID_LABEL_PATTERN, '')
      .replace(LEADING_ID_PUNCTUATION_PATTERN, '')
      .trim();

    if (!normalized) {
      return undefined;
    }

    return isEntityId(normalized) ? normalized : undefined;
  }
}
