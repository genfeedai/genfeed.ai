import {
  X_MENTION_MONTHLY_LIMIT,
  X_MENTION_PRICE_USD,
} from '@api/services/reply-bot/x-mention.constants';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export type XMentionUsageSnapshot = {
  deliveredMentions: number;
  estimatedSpendUsd: number;
  isAtLimit: boolean;
  monthStart: Date;
};

function startOfUtcMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function toSnapshot(
  monthStart: Date,
  deliveredMentions: number,
): XMentionUsageSnapshot {
  return {
    deliveredMentions,
    estimatedSpendUsd: deliveredMentions * X_MENTION_PRICE_USD,
    isAtLimit: deliveredMentions >= X_MENTION_MONTHLY_LIMIT,
    monthStart,
  };
}

/**
 * Counts the X mentions delivered each calendar month (UTC). X bills every
 * delivery, repeats included, so every delivery counts.
 */
@Traced()
@Injectable()
export class XMentionUsageService {
  constructor(private readonly prisma: PrismaService) {}

  async recordDelivery(now = new Date()): Promise<XMentionUsageSnapshot> {
    const monthStart = startOfUtcMonth(now);
    const usage = await this.prisma.xMentionUsage.upsert({
      create: { deliveredMentions: 1, monthStart },
      update: { deliveredMentions: { increment: 1 } },
      where: { monthStart },
    });
    return toSnapshot(monthStart, usage.deliveredMentions);
  }

  async currentMonth(now = new Date()): Promise<XMentionUsageSnapshot> {
    const monthStart = startOfUtcMonth(now);
    const usage = await this.prisma.xMentionUsage.findUnique({
      where: { monthStart },
    });
    return toSnapshot(monthStart, usage?.deliveredMentions ?? 0);
  }
}
