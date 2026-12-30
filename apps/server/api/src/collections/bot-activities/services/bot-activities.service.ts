import {
  assertYoutubeAvailable,
  isYoutubeHiddenFrom,
} from '@api/action-origin/youtube-app-only.policy';
import { BotActivitiesQueryDto } from '@api/collections/bot-activities/dto/bot-activities-query.dto';
import type {
  BotActivity,
  BotActivityDocument,
} from '@api/collections/bot-activities/schemas/bot-activity.schema';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { buildPaginatedResult } from '@api/helpers/utils/paginated-result/paginated-result.util';
import { scopedWhere } from '@api/index';
import {
  botActivityNotOnYoutubeWhere,
  replyBotConfigOnYoutubeWhere,
} from '@api/services/reply-bot/reply-bot-youtube-visibility.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { BotActivitySkipReason, BotActivityStatus } from '@genfeedai/contracts';
import { Prisma, toPrismaJson } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const DEFAULT_BOT_ACTIVITIES_PAGE_SIZE = 20;

export interface BotActivityStats {
  total: number;
  completed: number;
  failed: number;
  skipped: number;
  pending: number;
  totalReplies: number;
  totalDms: number;
}

export type BotActivityCreateInput = {
  brandId?: string | null;
  data?: Record<string, unknown>;
  monitoredAccountId?: string | null;
  organizationId: string;
  replyBotConfigId?: string | null;
  userId: string;
  [key: string]: unknown;
};

const BOT_ACTIVITY_COLUMNS = new Set([
  'brandId',
  'data',
  'isDeleted',
  'monitoredAccountId',
  'organizationId',
  'replyBotConfigId',
  'userId',
]);

const BOT_ACTIVITY_IDENTITY_KEYS = new Set([
  'brand',
  'brandId',
  'monitoredAccount',
  'monitoredAccountId',
  'organization',
  'organizationId',
  'replyBotConfig',
  'replyBotConfigId',
  'user',
  'userId',
]);

@Traced()
@Injectable()
export class BotActivitiesService extends BaseService<
  BotActivityDocument,
  BotActivityCreateInput,
  Partial<BotActivity>,
  Prisma.BotActivityWhereInput
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
  ) {
    super(prisma, 'botActivity', logger);
  }

  /** An activity of a YouTube reply bot is refused to an outside caller. */
  override async findOne(
    params: Parameters<BaseService<BotActivityDocument>['findOne']>[0],
    populate: Parameters<BaseService<BotActivityDocument>['findOne']>[1] = [],
  ): Promise<BotActivityDocument | null> {
    const activity = await super.findOne(params, populate);
    if (activity && isYoutubeHiddenFrom()) {
      const isYoutubeActivity =
        (await this.delegate.count({
          where: {
            id: activity.id,
            replyBotConfig: { is: replyBotConfigOnYoutubeWhere() },
          },
        })) > 0;
      if (isYoutubeActivity) assertYoutubeAvailable();
    }
    return activity;
  }

  private isActivityObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  override create(input: BotActivityCreateInput): Promise<BotActivityDocument> {
    const data = this.isActivityObject(input.data) ? { ...input.data } : {};

    for (const key of BOT_ACTIVITY_IDENTITY_KEYS) {
      delete data[key];
    }

    for (const [key, value] of Object.entries(input)) {
      if (
        !BOT_ACTIVITY_COLUMNS.has(key) &&
        !BOT_ACTIVITY_IDENTITY_KEYS.has(key) &&
        value !== undefined
      ) {
        data[key] = value;
      }
    }

    return super.create({
      brandId: input.brandId,
      data,
      isDeleted: input.isDeleted,
      monitoredAccountId: input.monitoredAccountId,
      organizationId: input.organizationId,
      replyBotConfigId: input.replyBotConfigId,
      userId: input.userId,
    });
  }

  private normalizeActivity(
    activity: BotActivityDocument,
  ): BotActivityDocument {
    const data = this.isActivityObject(activity.data)
      ? { ...activity.data }
      : {};

    for (const key of BOT_ACTIVITY_IDENTITY_KEYS) {
      delete data[key];
    }
    // The promoted columns are copies of `data` keys for filtering; the
    // document reads them from `data`, so a key `data` lacks stays absent.
    const {
      botType: _botType,
      dmSent: _dmSent,
      isIntentNeedsReview: _isIntentNeedsReview,
      isManuallyPosted: _isManuallyPosted,
      replyTweetId: _replyTweetId,
      status: _status,
      triggerTweetId: _triggerTweetId,
      ...columns
    } = activity as unknown as Record<string, unknown>;

    return {
      ...(data as Partial<BotActivityDocument>),
      ...(columns as unknown as BotActivityDocument),
      data,
    };
  }

  private async patchActivity(
    where: Record<string, unknown>,
    patch: Record<string, unknown>,
    columns: Pick<
      Prisma.BotActivityUncheckedUpdateInput,
      'socialMessageId'
    > = {},
  ): Promise<BotActivityDocument | null> {
    const existing = await this.prisma.botActivity.findFirst({
      where,
      select: { data: true, id: true, organizationId: true },
    });

    if (!existing) {
      return null;
    }

    const currentData = this.isActivityObject(existing.data)
      ? existing.data
      : {};
    const updated = await this.prisma.botActivity.update({
      data: {
        ...columns,
        data: toPrismaJson({
          ...currentData,
          ...patch,
        }),
      },
      where: scopedWhere(existing.organizationId, { id: existing.id }),
    });

    return this.normalizeActivity(updated as unknown as BotActivityDocument);
  }

  /**
   * The needs-review hold on a comment (#4866): the skipped activity that
   * queued it for a person. While one exists the bot must not decide the
   * comment again — a redelivered webhook or the next poll would otherwise
   * spend another decision and, on a confident answer, auto-reply to a
   * comment a human was asked to handle. The hold ends when the human flow
   * marks the comment processed; callers check that first.
   */
  async findIntentReviewHold(
    organizationId: string,
    triggerTweetId: string,
  ): Promise<BotActivityDocument | null> {
    const existing = await this.prisma.botActivity.findFirst({
      orderBy: { createdAt: 'desc' },
      where: scopedWhere(organizationId, {
        isIntentNeedsReview: true,
        triggerTweetId,
      }),
    });

    return existing
      ? this.normalizeActivity(existing as unknown as BotActivityDocument)
      : null;
  }

  /**
   * Find activities with filters, paginated in SQL. `status` and `botType`
   * are columns promoted from `data`, so they filter in the `where` rather
   * than in an in-memory pass over every row.
   */
  async findWithFilters(
    organizationId: string,
    brandId: string | undefined,
    query: BotActivitiesQueryDto,
  ): Promise<AggregatePaginateResult<BotActivityDocument>> {
    const where: Record<string, unknown> = scopedWhere(organizationId, {
      ...(brandId ? { brandId } : {}),
      ...botActivityNotOnYoutubeWhere(),
    });

    if (query.replyBotConfigId) {
      where.replyBotConfigId = query.replyBotConfigId;
    }

    if (query.monitoredAccountId) {
      where.monitoredAccountId = query.monitoredAccountId;
    }

    const createdAt = this.buildCreatedAtRange(
      query.fromDate ? new Date(query.fromDate) : undefined,
      query.toDate ? new Date(query.toDate) : undefined,
    );
    if (createdAt) {
      where.createdAt = createdAt;
    }

    if (query.botType) {
      where.botType = query.botType;
    }
    if (query.status) {
      where.status = query.status;
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_BOT_ACTIVITIES_PAGE_SIZE;

    const [rows, totalDocs] = await Promise.all([
      this.delegate.findMany({
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        where,
      }) as Promise<BotActivityDocument[]>,
      this.delegate.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map((activity) => this.normalizeActivity(activity)),
      totalDocs,
      page,
      limit,
    );
  }

  private buildCreatedAtRange(
    fromDate?: Date,
    toDate?: Date,
  ): Prisma.DateTimeFilter | undefined {
    if (!fromDate && !toDate) {
      return undefined;
    }

    return {
      ...(fromDate ? { gte: fromDate } : {}),
      ...(toDate ? { lte: toDate } : {}),
    };
  }

  /**
   * Get aggregated statistics for an organization. Every figure is a
   * database `count` over the same scoped window, so no row is loaded.
   */
  async getStats(
    organizationId: string,
    brandId: string | undefined,
    replyBotConfigId?: string,
    fromDate?: Date,
    toDate?: Date,
  ): Promise<BotActivityStats> {
    const where: Record<string, unknown> = scopedWhere(organizationId, {
      ...(brandId ? { brandId } : {}),
      ...botActivityNotOnYoutubeWhere(),
    });

    if (replyBotConfigId) {
      where.replyBotConfigId = replyBotConfigId;
    }

    const createdAt = this.buildCreatedAtRange(fromDate, toDate);
    if (createdAt) {
      where.createdAt = createdAt;
    }

    const countWhere = (extra: Prisma.BotActivityWhereInput): Promise<number> =>
      this.delegate.count({ where: { ...where, ...extra } });
    const countStatus = (status: BotActivityStatus): Promise<number> =>
      countWhere({ status });

    const [total, completed, failed, pending, skipped, totalReplies, totalDms] =
      await Promise.all([
        this.delegate.count({ where }),
        countStatus(BotActivityStatus.COMPLETED),
        countStatus(BotActivityStatus.FAILED),
        countStatus(BotActivityStatus.PENDING),
        countStatus(BotActivityStatus.SKIPPED),
        countWhere({ replyTweetId: { not: null } }),
        countWhere({ dmSent: true }),
      ]);

    return {
      completed,
      failed,
      pending,
      skipped,
      total,
      totalDms,
      totalReplies,
    };
  }

  /**
   * Mark activity as processing
   */
  markProcessing(id: string): Promise<BotActivityDocument> {
    return this.patchActivity(
      { id, isDeleted: false },
      { status: BotActivityStatus.PROCESSING },
    ).then((activity) => {
      if (!activity) {
        throw new NotFoundException('Bot activity');
      }

      return activity;
    });
  }

  /**
   * Mark activity as completed with reply info
   */
  markCompleted(
    id: string,
    replyTweetId: string,
    replyTweetText: string,
    replyTweetUrl?: string,
    dmSent?: boolean,
    dmText?: string,
  ): Promise<BotActivityDocument> {
    const updateData: Record<string, unknown> = {
      processedAt: new Date(),
      replyTweetId,
      replyTweetText,
      replyTweetUrl,
      status: BotActivityStatus.COMPLETED,
    };

    if (dmSent !== undefined) {
      updateData.dmSent = dmSent;
    }

    if (dmText) {
      updateData.dmText = dmText;
    }

    return this.patchActivity({ id, isDeleted: false }, updateData).then(
      (activity) => {
        if (!activity) {
          throw new NotFoundException('Bot activity');
        }

        return activity;
      },
    );
  }

  /**
   * Mark activity as failed
   */
  markFailed(
    id: string,
    errorMessage: string,
    errorDetails?: Record<string, unknown>,
  ): Promise<BotActivityDocument> {
    return this.patchActivity(
      { id, isDeleted: false },
      {
        errorDetails,
        errorMessage,
        processedAt: new Date(),
        status: BotActivityStatus.FAILED,
      },
    ).then((activity) => {
      if (!activity) {
        throw new NotFoundException('Bot activity');
      }

      return activity;
    });
  }

  /**
   * Mark activity as skipped
   */
  markSkipped(id: string, skipReason: string): Promise<BotActivityDocument> {
    return this.patchActivity(
      { id, isDeleted: false },
      {
        processedAt: new Date(),
        skipReason,
        status: BotActivityStatus.SKIPPED,
      },
    ).then((activity) => {
      if (!activity) {
        throw new NotFoundException('Bot activity');
      }

      return activity;
    });
  }

  /**
   * Update activity status with optional additional data
   */
  async updateStatus(
    id: string,
    organizationId: string,
    updateData: {
      draftReplyText?: string;
      /** Why a drafted reply needs a person's review before it is posted. */
      reviewNote?: string;
      status?: BotActivityStatus;
      replyTweetId?: string;
      replyTweetUrl?: string;
      replyText?: string;
      dmSent?: boolean;
      dmText?: string;
      errorMessage?: string;
      completedAt?: Date;
      /** The reply as stored in `SocialMessage`. */
      socialMessageId?: string;
    },
  ): Promise<BotActivityDocument | null> {
    const update: Record<string, unknown> = {};

    if (updateData.draftReplyText !== undefined) {
      update.draftReplyText = updateData.draftReplyText;
    }
    if (updateData.reviewNote !== undefined) {
      update.reviewNote = updateData.reviewNote;
    }
    if (updateData.status !== undefined) {
      update.status = updateData.status;
    }
    if (updateData.replyTweetId !== undefined) {
      update.replyTweetId = updateData.replyTweetId;
    }
    if (updateData.replyTweetUrl !== undefined) {
      update.replyTweetUrl = updateData.replyTweetUrl;
    }
    if (updateData.replyText !== undefined) {
      update.replyTweetText = updateData.replyText;
    }
    if (updateData.dmSent !== undefined) {
      update.dmSent = updateData.dmSent;
    }
    if (updateData.dmText !== undefined) {
      update.dmText = updateData.dmText;
    }
    if (updateData.errorMessage !== undefined) {
      update.errorMessage = updateData.errorMessage;
    }
    if (updateData.completedAt !== undefined) {
      update.processedAt = updateData.completedAt;
    }

    return this.patchActivity(
      scopedWhere(organizationId, { id }),
      update,
      updateData.socialMessageId
        ? { socialMessageId: updateData.socialMessageId }
        : {},
    );
  }

  /**
   * Updates the pending activity of one bot and comment, and nothing else: a
   * finished one is never rewritten, even when it finishes in between. A field
   * set to `undefined` is removed. Returns whether there was one.
   */
  async patchPending(
    organizationId: string,
    comment: { replyBotConfigId: string; triggerTweetId: string },
    patch: Record<string, unknown>,
  ): Promise<boolean> {
    const pending = scopedWhere(organizationId, {
      ...comment,
      status: BotActivityStatus.PENDING,
    });
    const existing = await this.prisma.botActivity.findFirst({
      select: { data: true, id: true },
      where: pending,
    });
    if (!existing) {
      return false;
    }

    const current = this.isActivityObject(existing.data) ? existing.data : {};
    const updated = await this.prisma.botActivity.updateMany({
      data: { data: toPrismaJson({ ...current, ...patch }) },
      where: scopedWhere(organizationId, {
        ...comment,
        id: existing.id,
        status: BotActivityStatus.PENDING,
      }),
    });
    return updated.count > 0;
  }

  private manualReplyWhere(
    organizationId: string,
    brandId: string | null | undefined,
    extra: Prisma.BotActivityWhereInput = {},
  ): Prisma.BotActivityWhereInput {
    return scopedWhere(organizationId, {
      ...(brandId ? { brandId } : {}),
      isManuallyPosted: true,
      status: BotActivityStatus.COMPLETED,
      ...extra,
    });
  }

  /** Drafts waiting for a person to review and post them. */
  countAwaitingApproval(
    organizationId: string,
    brandId: string | null | undefined,
  ): Promise<number> {
    return this.delegate.count({
      where: scopedWhere(organizationId, {
        ...(brandId ? { brandId } : {}),
        status: BotActivityStatus.AWAITING_APPROVAL,
      }),
    });
  }

  /**
   * Replies a person posted from the queue since `since`. Counted from the
   * database so a restart can never reset the daily cap.
   */
  countManuallyPostedSince(
    organizationId: string,
    brandId: string | null | undefined,
    since: Date,
  ): Promise<number> {
    return this.delegate.count({
      where: this.manualReplyWhere(organizationId, brandId, {
        updatedAt: { gte: since },
      }),
    });
  }

  async findLatestManuallyPostedAt(
    organizationId: string,
    brandId: string | null | undefined,
  ): Promise<Date | null> {
    const latest = (await this.delegate.findFirst({
      orderBy: { updatedAt: 'desc' },
      where: this.manualReplyWhere(organizationId, brandId),
    })) as { updatedAt: Date } | null;

    return latest?.updatedAt ?? null;
  }

  /** The person edited the draft before opening it in X. */
  updateDraft(
    id: string,
    organizationId: string,
    draftReplyText: string,
  ): Promise<BotActivityDocument | null> {
    return this.patchActivity(scopedWhere(organizationId, { id }), {
      draftReplyText,
    });
  }

  /** The person posted the reply themselves in X. */
  markManuallyPosted(
    id: string,
    organizationId: string,
    replyText: string,
  ): Promise<BotActivityDocument | null> {
    return this.patchActivity(scopedWhere(organizationId, { id }), {
      isManuallyPosted: true,
      processedAt: new Date(),
      replyTweetText: replyText,
      status: BotActivityStatus.COMPLETED,
    });
  }

  markDismissed(
    id: string,
    organizationId: string,
  ): Promise<BotActivityDocument | null> {
    return this.patchActivity(scopedWhere(organizationId, { id }), {
      processedAt: new Date(),
      skipReason: BotActivitySkipReason.DISMISSED,
      status: BotActivityStatus.SKIPPED,
    });
  }
}
