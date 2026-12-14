import {
  type BrandAccessActor,
  BrandAccessService,
} from '@api/authorization/brand-access/brand-access.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PRODUCT_EMAIL_TOPICS } from '@genfeedai/contracts/interfaces/notifications/notification-preference.interface';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { buildDailyBrief, localClock } from './daily-brief';

export const DAILY_TOPIC = 'analytics.daily_brief';
export const emailAvailable = PRODUCT_EMAIL_TOPICS.some(
  (topic) => String(topic) === DAILY_TOPIC,
);
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
type Settings = { localTime: string; timezone: string; isEnabled: boolean };
type Scope = { organizationId: string; brandId: string };

@Injectable()
export class DailyCoachService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: BrandAccessService,
  ) {}
  async read(actor: BrandAccessActor, brandId: string, now = new Date()) {
    await this.access.assert(actor, brandId);
    const pref = await this.prisma.analyticsDailyCoach.findFirst({
      where: {
        userId: actor.userId,
        organizationId: actor.organizationId,
        brandId,
      },
    });
    if (!pref?.isEnabled)
      return {
        isEnabled: false,
        localTime: pref?.localTime ?? '22:00',
        timezone: pref?.timezone ?? null,
        brief: null,
        emailAvailable,
      };
    const { day } = localClock(now, pref.timezone);
    const brief =
      pref.lastDay === day && pref.hit && pref.flop && pref.nextPost
        ? { hit: pref.hit, flop: pref.flop, nextPost: pref.nextPost }
        : null;
    return {
      isEnabled: true,
      localTime: pref.localTime,
      timezone: pref.timezone,
      brief,
      emailAvailable,
    };
  }
  async save(actor: BrandAccessActor, brandId: string, settings: Settings) {
    if (actor.isApiKey) throw new ForbiddenException();
    await this.access.assert(actor, brandId);
    const { isEnabled, localTime, timezone } = settings;
    if (
      typeof isEnabled !== 'boolean' ||
      typeof localTime !== 'string' ||
      !TIME_PATTERN.test(localTime) ||
      typeof timezone !== 'string' ||
      !timezone ||
      timezone.length > 100
    )
      throw new BadRequestException('Invalid brief schedule');
    try {
      localClock(new Date(), timezone);
    } catch {
      throw new BadRequestException('Invalid time zone');
    }
    const { organizationId, userId } = actor;
    if (!isEnabled) {
      await this.prisma.analyticsDailyCoach.updateMany({
        where: { userId, organizationId, brandId },
        data: { isEnabled: false },
      });
    } else {
      await this.prisma.$transaction(
        async (tx) => {
          const previous = await tx.analyticsDailyCoach.findUnique({
            where: { userId },
            select: { brandId: true, organizationId: true },
          });
          const switching =
            previous &&
            (previous.brandId !== brandId ||
              previous.organizationId !== organizationId);
          const data = {
            brandId,
            organizationId,
            localTime,
            timezone,
            isEnabled,
          };
          await tx.analyticsDailyCoach.upsert({
            where: { userId },
            create: { ...data, userId },
            update: {
              ...data,
              ...(switching
                ? { hit: null, flop: null, nextPost: null, queuedAt: null }
                : {}),
            },
          });
        },
        { isolationLevel: 'Serializable' },
      );
    }
    return this.read(actor, brandId);
  }
  async summarize({ organizationId, brandId }: Scope, now: Date) {
    const posts = await this.prisma.postAnalytics.findMany({
      where: {
        organizationId,
        brandId,
        isDeleted: false,
        post: {
          organizationId,
          brandId,
          isDeleted: false,
          status: 'published',
          publishedAt: { gte: new Date(now.getTime() - 86400000), lte: now },
        },
      },
      orderBy: [{ date: 'desc' }, { postId: 'asc' }],
      distinct: ['postId'],
      select: {
        postId: true,
        totalComments: true,
        metricAvailability: true,
        post: { select: { description: true, platform: true, category: true } },
      },
    });
    return buildDailyBrief(posts);
  }
}
