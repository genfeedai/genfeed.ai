import { filmInputs } from '@api/events/event-film-catalog';
import { filmCutoff } from '@api/events/event-film-config';
import { EventFilmEmailService } from '@api/events/event-film-email.service';
import {
  EventFilmMediaService,
  type FilmOrder,
} from '@api/events/event-film-media.service';
import { nextFilmReminder } from '@api/events/event-film-reminders.service';
import { filmReviewUntil } from '@api/events/event-film-review-window';
import { storySchema } from '@api/events/event-film-story';
import { runFilmWorkflow } from '@api/events/event-film-workflow';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  FILM_ASPECT_RATIOS,
  filmFormat,
  otherFilmFormat,
} from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

const LEASE = 120_000;
const MINUTE = 60_000;
/** Waits before a phase that failed runs again; a paid film outlasts a provider outage. */
const PAID_RETRY_DELAYS = [1, 5, 15, 30, 60].map((n) => n * MINUTE);
/** A visitor is watching the page for the free poster, so it gives up sooner. */
const PREVIEW_RETRY_DELAYS = [MINUTE, MINUTE];

@Traced()
@Injectable()
export class EventFilmFulfilmentService
  implements OnModuleInit, OnModuleDestroy
{
  private timer?: ReturnType<typeof setInterval>;
  private readonly active = new Set<string>();
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: EventFilmMediaService,
    private readonly email: EventFilmEmailService,
    private readonly files: FilesClientService,
    private readonly logger: LoggerService,
  ) {}
  onModuleInit() {
    this.timer = setInterval(
      () =>
        void this.resume().catch((error) =>
          this.logger.error('Film recovery failed', error),
        ),
      30000,
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async resume() {
    const orders = await this.prisma.eventFilm.findMany({
      where: {
        nextRunAt: { lte: new Date() },
        order: { is: { isDeleted: false, expiresAt: { gt: new Date() } } },
      },
      select: { orderId: true },
      orderBy: { nextRunAt: 'asc' },
      take: 10,
    });
    for (const row of orders) this.start(row.orderId);
  }

  start(id: string) {
    if (this.active.has(id)) return;
    this.active.add(id);
    void this.advance(id)
      .catch((error) => this.logger.error('Film workflow interrupted', error))
      .finally(() => this.active.delete(id));
  }

  async advance(orderId: string) {
    const now = new Date();
    let lease = new Date(now.getTime() + LEASE);
    // sql-risk-audit: ignore bulk-write-tenant-review -- Claim one due anonymous film, including an expired worker lease.
    const claim = await this.prisma.eventFilm.updateMany({
      where: {
        orderId,
        nextRunAt: { lte: now },
        order: { is: { isDeleted: false, expiresAt: { gt: now } } },
      },
      data: { nextRunAt: lease },
    });
    if (!claim.count) return;
    const renew = async () => {
      const next = new Date(Date.now() + LEASE);
      await this.prisma.eventFilm.update({
        where: { orderId, nextRunAt: lease },
        data: { nextRunAt: next },
      });
      lease = next;
    };
    const timer = setInterval(
      () =>
        void renew().catch((error) =>
          this.logger.error('Film lease expired', error),
        ),
      LEASE / 3,
    );
    timer.unref();
    try {
      const film = await this.prisma.eventFilm.findUniqueOrThrow({
        where: { orderId },
        include: { order: true, items: { orderBy: { position: 'asc' } } },
      });
      const order = { ...film.order, film };
      if (film.order.isDeleted) return;
      if (
        film.phase === 'review' &&
        film.reviewUntil &&
        film.reviewUntil <= now
      ) {
        await this.prisma.eventFilm.update({
          where: { orderId, nextRunAt: lease, phase: 'review' },
          data: { phase: 'render', approvedAt: now, nextRunAt: new Date() },
        });
        return;
      }
      const emailPhase = film.phase;
      if (
        emailPhase === 'preview' ||
        emailPhase === 'review' ||
        emailPhase === 'ready' ||
        emailPhase === 'failed'
      ) {
        const phase = emailPhase;
        await this.email.send(order, phase);
        await this.prisma.eventFilm.update({
          where: { orderId, nextRunAt: lease },
          data: {
            emailPhase: phase,
            ...(phase === 'preview' && !film.unsubscribedAt
              ? { reminderAt: nextFilmReminder(order.slug, now, 0) }
              : {}),
            nextRunAt: phase === 'review' ? film.reviewUntil : null,
            ...(phase === 'ready'
              ? { order: { update: { deliveryEmailSentAt: now } } }
              : {}),
          },
        });
        return;
      }
      let phase: string;
      try {
        phase = await this.work(order);
      } catch (error) {
        const failed = await this.prisma.eventFilmItem.findFirst({
          where: { orderId, failureKind: { not: null } },
        });
        const delays = order.paidAt ? PAID_RETRY_DELAYS : PREVIEW_RETRY_DELAYS;
        const delay = delays[film.attempts];
        if (!failed && delay !== undefined) {
          await this.prisma.eventFilm.update({
            where: { orderId, nextRunAt: lease },
            data: {
              attempts: { increment: 1 },
              nextRunAt: new Date(Date.now() + delay),
            },
          });
          throw error;
        }
        this.logger.error('Film workflow exhausted retries', error);
        phase = 'failed';
      }
      const reviewUntil =
        phase === 'review'
          ? (film.reviewUntil ??
            filmReviewUntil(order.slug, order.paidAt ?? new Date(), new Date()))
          : film.reviewUntil;
      const finished = phase === 'ready' || phase === 'failed';
      await this.prisma.eventFilm.update({
        where: { orderId, nextRunAt: lease, phase: film.phase },
        data: {
          phase,
          attempts: 0,
          reviewUntil,
          nextRunAt:
            phase === 'review' && film.emailPhase === 'review'
              ? reviewUntil
              : new Date(),
          ...(finished
            ? { order: { update: { status: phase, readyAt: new Date() } } }
            : {}),
        },
      });
    } finally {
      clearInterval(timer);
    }
  }

  private async work(order: FilmOrder) {
    const { film } = order;
    const preview = film.phase === 'poster';
    if (!preview && !order.paidAt) throw new Error('Film requires payment');
    const inputs = filmInputs(order, await this.media.reference(order));
    const run = (key: string, values: Record<string, unknown>) =>
      runFilmWorkflow(key, values, `${order.id}/${key}`, (step) =>
        this.media.execute(order, step),
      );
    if (preview) {
      await run('story-film-poster', { ...inputs, printable: 0 });
      return 'preview';
    }
    if (film.phase === 'script') {
      if (order.paidAt && order.paidAt.getTime() > filmCutoff(order.slug)) {
        await run('story-film-poster', { ...inputs, printable: 1 });
      }
      await run('story-film-script', inputs);
      return 'scenes';
    }
    const script =
      film.items.find((row) => row.kind === 'script')?.narration ?? '';
    const original = storySchema(inputs.sceneCount).parse(JSON.parse(script));
    if (film.phase === 'scenes') {
      const output = await run('story-film-scenes', {
        ...inputs,
        scenes: original.scenes,
        scriptJson: script,
      });
      if (
        !output.reviewGate ||
        film.items.filter((i) => i.kind === 'still' && i.completedAt).length !==
          inputs.sceneCount
      )
        throw new Error('Incomplete story review');
      return 'review';
    }
    if (!film.approvedAt) throw new Error('Approval required');
    const scenes = await Promise.all(
      film.items
        .filter((i) => i.kind === 'still')
        .map(async (row) => ({
          narration: row.narration,
          imagePrompt: row.imagePrompt,
          motionPrompt: row.motionPrompt,
          imageUrl: await this.files.getPresignedDownloadUrlForObjectKey(
            row.storageKey ?? '',
            3600,
          ),
        })),
    );
    const lines = scenes.map((scene) => scene.narration);
    if (film.addons.includes('letter') && film.letter) lines.push(film.letter);
    const scriptJson = JSON.stringify({
      scenes: scenes.map(({ imageUrl: _, ...scene }) => scene),
    });
    const values = {
      ...inputs,
      scriptJson,
      scenes,
      lines,
      musicUrl: '',
    };
    if (film.addons.includes('song')) await run('story-credits-song', values);
    if (film.addons.includes('book')) await run('story-picture-book', values);
    if (film.addons.includes('radio')) await run('story-radio-play', values);
    const song = film.items.find((row) => row.kind === 'song')?.storageKey;
    const format = filmFormat(film.format);
    const formats = film.addons.includes('format')
      ? [format, otherFilmFormat(format)]
      : [format];
    for (const key of formats)
      await run('story-film-render', {
        ...values,
        aspectRatio: FILM_ASPECT_RATIOS[key],
        songUrl: song
          ? await this.files.getPresignedDownloadUrlForObjectKey(song)
          : '',
      });
    return 'ready';
  }
}
