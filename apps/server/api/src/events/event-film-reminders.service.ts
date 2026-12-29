import { filmCutoff } from '@api/events/event-film-config';
import { EventFilmEmailService } from '@api/events/event-film-email.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

const DAY = 86400_000;
const delays = [DAY, 2 * DAY, 4 * DAY];

const filmDeadline = (slug: string) => filmCutoff(slug) - DAY;
// An event without a cutoff has no deadline email, so nothing is left to schedule.
const reminderDate = (time: number) =>
  Number.isFinite(time) ? new Date(time) : null;

export function nextFilmReminder(slug: string, sentAt: Date, count: number) {
  const deadline = filmDeadline(slug);
  const now = sentAt.getTime();
  if (now >= deadline || count > delays.length) return null;
  const next = now + (delays[count] ?? Number.POSITIVE_INFINITY);
  return reminderDate(next + DAY / 2 < deadline ? next : deadline);
}

@Traced()
@Injectable()
export class EventFilmRemindersService
  implements OnModuleInit, OnModuleDestroy
{
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  constructor(
    private readonly db: PrismaService,
    private readonly email: EventFilmEmailService,
    private readonly files: FilesClientService,
    private readonly logger: LoggerService,
  ) {}
  onModuleInit() {
    this.timer = setInterval(
      () =>
        void this.sweep().catch((error) =>
          this.logger.error('Film reminder sweep failed', error),
        ),
      60000,
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async sweep(now = new Date()) {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.expire(now);
      const eligible = {
        phase: 'preview',
        unsubscribedAt: null,
        order: {
          is: { isDeleted: false, paidAt: null, expiresAt: { gt: now } },
        },
      };
      const rows = await this.db.eventFilm.findMany({
        where: { ...eligible, reminderAt: { lte: now } },
        take: 25,
        orderBy: { reminderAt: 'asc' },
        select: {
          orderId: true,
          reminderAt: true,
          reminderCount: true,
          order: { select: { slug: true } },
        },
      });
      for (const row of rows) {
        const { orderId, reminderAt, reminderCount } = row;
        const { slug } = row.order;
        const deadline = filmDeadline(slug);
        const lease = new Date(now.getTime() + 300_000);
        // A later cutoff can find every reminder already sent: only the deadline email is left.
        const spent =
          reminderCount >= delays.length && now.getTime() < deadline;
        // sql-risk-audit: ignore bulk-write-tenant-review -- Claim a single due guest preview using its persisted send slot.
        const claim = await this.db.eventFilm.updateMany({
          where: { ...eligible, orderId, reminderAt, reminderCount },
          data: { reminderAt: spent ? reminderDate(deadline) : lease },
        });
        if (!claim.count || spent) continue;
        const film = await this.db.eventFilm.findFirst({
          where: { ...eligible, orderId, reminderAt: lease },
          include: { order: true, items: { where: { kind: 'poster' } } },
        });
        if (!film) continue;
        const last = now.getTime() >= deadline;
        try {
          if (now.getTime() < filmCutoff(slug))
            await this.email.send(
              { ...film.order, film },
              last ? 'deadline' : 'reminder',
              reminderCount,
            );
          // sql-risk-audit: ignore bulk-write-tenant-review -- A payment or opt-out cancels this exact lease.
          await this.db.eventFilm.updateMany({
            where: { ...eligible, orderId, reminderAt: lease },
            data: {
              reminderAt: nextFilmReminder(slug, now, reminderCount + 1),
              reminderCount: { increment: 1 },
            },
          });
        } catch (error) {
          this.logger.error('Film reminder delivery failed', error);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private async expire(now: Date) {
    // tenant-scope-ignore: one-year retention for unpaid guest film previews only.
    const expired = await this.db.eventOrder.findMany({
      where: { expiresAt: { lte: now }, paidAt: null, film: { isNot: null } },
      take: 10,
      include: { film: { include: { items: true } } },
    });
    for (const order of expired) {
      if (!order.film) continue;
      try {
        // tenant-scope-ignore: prevent an expired guest checkout racing deletion of its media.
        // sql-risk-audit: ignore bulk-write-tenant-review -- Freeze this one expired unpaid order before deleting its files.
        const expiredOrder = await this.db.eventOrder.updateMany({
          where: { id: order.id, expiresAt: { lte: now }, paidAt: null },
          data: { isDeleted: true },
        });
        if (!expiredOrder.count) continue;
        const keys = new Set([
          ...order.film.sourceKeys,
          ...order.film.items.map((i) => i.storageKey),
        ]);
        for (const key of keys) {
          if (!key) continue;
          // tenant-scope-ignore: avoid removing a photo reused by a different guest order.
          const shared = await this.db.eventOrder.findFirst({
            where: {
              id: { not: order.id },
              OR: [
                { sourceKey: key },
                { film: { is: { sourceKeys: { has: key } } } },
              ],
            },
            select: { id: true },
          });
          if (!shared) await this.files.deleteStoredObject(key);
        }
        // tenant-scope-ignore: remove only the expired unpaid guest order and its cascading private data.
        await this.db.eventOrder.delete({
          where: { id: order.id, paidAt: null, expiresAt: { lte: now } },
        });
      } catch (error) {
        this.logger.error('Expired film cleanup failed', error);
      }
    }
  }
}
