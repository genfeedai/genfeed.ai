import { dailyBriefEmail, localClock } from '@api/analytics/daily-brief';
import { DailyCoachService } from '@api/analytics/daily-coach.service';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { EmailPerformanceService } from '@api/services/email-performance/email-performance.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import { ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC } from '@genfeedai/contracts/interfaces';
import type { AnalyticsDailyCoach } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';

const PAGE_SIZE = 100;
@Injectable()
export class DailyBriefScheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly coach: DailyCoachService,
    private readonly access: BrandAccessService,
    private readonly email: EmailPerformanceService,
    private readonly config: ConfigService,
    private readonly logger: LoggerService,
  ) {}
  async sweep(now = new Date()) {
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.prisma.user.findMany({
        where: {
          isDeleted: false,
          ...(cursor ? { id: { gt: cursor } } : {}),
          dailyCoach: {
            is: {
              isEnabled: true,
              brand: {
                is: {
                  isDeleted: false,
                  isActive: true,
                  organization: { is: { isDeleted: false } },
                },
              },
            },
          },
        },
        select: { id: true, dailyCoach: true },
        orderBy: { id: 'asc' },
        take: PAGE_SIZE,
      });
      for (const { dailyCoach: row } of rows) {
        if (!row) continue;
        try {
          await this.deliver(row, now);
        } catch {
          this.logger.warn('Daily brief unavailable', { userId: row.userId });
        }
      }
      if (rows.length < PAGE_SIZE) break;
      cursor = rows.at(-1)?.id;
    }
  }
  async deliver(row: AnalyticsDailyCoach, now: Date) {
    const { day, time } = localClock(now, row.timezone);
    if (
      !row.isEnabled ||
      time < row.localTime ||
      (row.lastDay && row.lastDay > day)
    )
      return;
    if (row.lastDay === day && (row.queuedAt || !row.hit)) return;
    const { brandId, organizationId, userId } = row;
    const where = { brandId, organizationId, userId, isEnabled: true };
    await this.access.assert({ userId, organizationId }, brandId);
    if (row.lastDay !== day) {
      const brief = await this.coach.summarize(row, now);
      const written = await this.prisma.analyticsDailyCoach.updateMany({
        where: { ...where, lastDay: row.lastDay, updatedAt: row.updatedAt },
        data: { ...brief, lastDay: day, queuedAt: null },
      });
      if (!written.count) return;
    }

    const saved = await this.prisma.analyticsDailyCoach.findFirst({
      where: { ...where, lastDay: day, queuedAt: null },
      include: {
        brand: {
          select: { slug: true, organization: { select: { slug: true } } },
        },
      },
    });
    if (!saved?.hit || !saved.flop || !saved.nextPost) return;
    const { hit, flop, nextPost, brand } = saved;
    const path = createBrandAppRoute(
      encodeURIComponent(brand.organization.slug),
      encodeURIComponent(brand.slug),
      APP_ROUTES.ANALYTICS.OVERVIEW,
    );
    const destinationUrl = new URL(
      path,
      this.config.get('GENFEEDAI_APP_URL') ?? 'https://app.genfeed.ai',
    ).href;
    await this.email.queueEmail({
      organizationId,
      userId,
      topic: ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
      subject: "Today's brief",
      templateKey: 'analytics-daily-brief',
      destinationUrl,
      html: dailyBriefEmail({ hit, flop, nextPost }, destinationUrl),
      policyData: { brandId },
      idempotencyKey: `analytics-daily-brief/${day}`,
    });
    await this.prisma.analyticsDailyCoach.updateMany({
      where: { ...where, lastDay: day, queuedAt: null },
      data: { queuedAt: now },
    });
  }
}
