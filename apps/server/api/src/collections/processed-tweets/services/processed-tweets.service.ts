import type { ProcessedTweet } from '@api/collections/processed-tweets/schemas/processed-tweet.schema';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import { ReplyBotType } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class ProcessedTweetsService extends BaseService<
  ProcessedTweet,
  Partial<ProcessedTweet>,
  Partial<ProcessedTweet>
> {
  constructor(
    public readonly prisma: PrismaService,
    readonly logger: LoggerService,
  ) {
    super(prisma, 'processedTweet', logger);
  }

  /**
   * Check if a tweet has already been processed
   */
  async isProcessed(
    tweetId: string,
    organizationId: string,
    processedBy: ReplyBotType,
  ): Promise<boolean> {
    const existing = await this.prisma.processedTweet.findFirst({
      where: { organizationId, processedBy, tweetId },
      select: { id: true },
    });
    return !!existing;
  }

  /**
   * Mark a tweet as processed
   */
  async markAsProcessed(
    tweetId: string,
    organizationId: string,
    processedBy: ReplyBotType,
    replyBotConfigId?: string,
    botActivityId?: string,
  ): Promise<ProcessedTweet> {
    try {
      const result = await this.prisma.processedTweet.create({
        data: {
          ...(botActivityId ? { botActivityId } : {}),
          organizationId,
          processedAt: new Date(),
          processedBy,
          ...(replyBotConfigId ? { replyBotConfigId } : {}),
          tweetId,
        },
      });
      return result as unknown as ProcessedTweet;
    } catch (error: unknown) {
      // Handle duplicate key error (tweet already processed)
      if ((error as { code?: string })?.code === 'P2002') {
        const existing = await this.prisma.processedTweet.findFirst({
          where: { organizationId, processedBy, tweetId },
        });
        if (!existing) {
          throw new Error(
            `Failed to find existing processed tweet after duplicate key error: ${tweetId}`,
          );
        }
        return existing as unknown as ProcessedTweet;
      }
      throw error;
    }
  }

  /**
   * Atomically claim a key. Returns true only for the caller that created the
   * row, so concurrent or replayed deliveries act on it at most once.
   */
  async tryClaim(
    tweetId: string,
    organizationId: string,
    processedBy: ReplyBotType,
    replyBotConfigId?: string,
  ): Promise<boolean> {
    try {
      await this.prisma.processedTweet.create({
        data: {
          organizationId,
          processedAt: new Date(),
          processedBy,
          ...(replyBotConfigId ? { replyBotConfigId } : {}),
          tweetId,
        },
      });
      return true;
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'P2002') {
        return false;
      }
      throw error;
    }
  }

  /** When a key was claimed, or `null` when it is free. */
  async findClaimedAt(
    tweetId: string,
    organizationId: string,
    processedBy: ReplyBotType,
  ): Promise<Date | null> {
    const claim = await this.prisma.processedTweet.findFirst({
      select: { processedAt: true },
      where: { organizationId, processedBy, tweetId },
    });
    return claim?.processedAt ?? null;
  }

  /** Undo a `tryClaim` for an action that never started. */
  async releaseClaim(
    tweetId: string,
    organizationId: string,
    processedBy: ReplyBotType,
  ): Promise<void> {
    await this.prisma.processedTweet.deleteMany({
      where: { organizationId: organizationId, processedBy, tweetId },
    });
  }

  /**
   * Bulk check if tweets have been processed
   * Returns a Set of tweet IDs that have been processed
   */
  async getProcessedTweetIds(
    tweetIds: string[],
    organizationId: string,
    processedBy: ReplyBotType,
  ): Promise<Set<string>> {
    const processed = await this.prisma.processedTweet.findMany({
      where: { organizationId, processedBy, tweetId: { in: tweetIds } },
      select: { tweetId: true },
    });
    return new Set(processed.map((p) => p.tweetId));
  }

  /**
   * Clean up processed-tweet deduplication rows older than the retention window.
   */
  async cleanupOldRecords(olderThanDays: number = 7): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - olderThanDays);

    // sql-risk-audit: ignore bulk-write-tenant-review -- Global TTL cleanup removes processed tweet dedupe rows by processedAt age only.
    // tenant-scope-ignore: global TTL cleanup of dedupe rows by age; rows hold no tenant content
    const result = await this.prisma.processedTweet.deleteMany({
      where: { processedAt: { lt: cutoffDate } },
    });

    return result.count;
  }
}
