import {
  hiddenYoutubeWhere,
  isYoutubeHiddenFrom,
} from '@api/action-origin/youtube-app-only.policy';
import {
  type BrandAccessActor,
  BrandAccessService,
} from '@api/authorization/brand-access/brand-access.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { buildDailyBrief, localClock } from './daily-brief';

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
type Settings = { localTime: string; timezone: string; isEnabled: boolean };
type Scope = { organizationId: string; brandId: string };

@Traced()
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
      };
    const { day } = localClock(now, pref.timezone);
    const stored =
      pref.lastDay === day && pref.hit && pref.flop && pref.nextPost
        ? { hit: pref.hit, flop: pref.flop, nextPost: pref.nextPost }
        : null;
    // The stored brief was written from every platform. A caller outside the
    // Genfeed app gets one built again without YouTube.
    const brief =
      stored && isYoutubeHiddenFrom()
        ? await this.summarize(
            { brandId, organizationId: actor.organizationId },
            now,
          )
        : stored;
    return {
      isEnabled: true,
      localTime: pref.localTime,
      timezone: pref.timezone,
      brief,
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
    await this.prisma.$transaction(
      async (tx) => {
        if (!isEnabled) {
          const result = await tx.analyticsDailyCoach.updateMany({
            where: {
              userId: actor.userId,
              organizationId: actor.organizationId,
              brandId,
            },
            data: { isEnabled: false },
          });
          if (!result.count) return;
        } else {
          const current = await tx.analyticsDailyCoach.findFirst({
            where: { userId, organizationId, brandId },
            select: { userId: true },
          });
          const data = {
            brandId,
            organizationId,
            localTime,
            timezone,
            isEnabled,
          };
          // A person has a single schedule, even if they belong to multiple
          // organizations. Switching clears the previous report without reading it.
          await tx.user.update({
            where: { id: userId, isDeleted: false },
            data: {
              dailyCoach: {
                upsert: {
                  create: data,
                  update: {
                    ...data,
                    ...(!current
                      ? {
                          hit: null,
                          flop: null,
                          nextPost: null,
                          queuedAt: null,
                        }
                      : {}),
                  },
                },
              },
            },
          });
        }
        // The email dispatcher independently checks this exact recipient and topic.
        const preference = {
          userId,
          topic: ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
          channel: 'email',
        };
        await tx.notificationPreference.upsert({
          where: { userId_topic_channel: preference },
          create: { ...preference, isEnabled },
          update: { isDeleted: false, isEnabled },
        });
      },
      { isolationLevel: 'Serializable' },
    );
    return this.read(actor, brandId);
  }
  async summarize({ organizationId, brandId }: Scope, now: Date) {
    const posts = await this.prisma.postAnalytics.findMany({
      where: scopedWhere(organizationId, {
        brandId,
        ...hiddenYoutubeWhere('YOUTUBE'),
        post: {
          is: {
            organizationId,
            brandId,
            isDeleted: false,
            status: 'published',
            publishedAt: { gte: new Date(now.getTime() - 86400000), lte: now },
          },
        },
      }),
      orderBy: [{ date: 'desc' }, { postId: 'asc' }],
      distinct: ['postId'],
      take: 250,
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
