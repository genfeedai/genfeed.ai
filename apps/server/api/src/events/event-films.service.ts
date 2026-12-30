import { randomUUID } from 'node:crypto';
import type { FilmPreviewDto } from '@api/events/dto/event-film.dto';
import { normalizeEventEmail } from '@api/events/event-email.util';
import { filmScoreCredit, filmStyleKey } from '@api/events/event-film-catalog';
import { filmConfig } from '@api/events/event-film-config';
import { EventFilmFulfilmentService } from '@api/events/event-film-fulfilment.service';
import { filmPets } from '@api/events/event-film-pets';
import { FILM_ITEM_KINDS, filmEdition } from '@api/events/event-film-render';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { EventUploadsService } from '@api/events/event-uploads.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { filmPetsSchema } from '@genfeedai/contracts/api-types/contracts/event-film-pet.contract';
import {
  type EventFilmView,
  FILM_ADDONS,
  FILM_TYPES,
  type FilmFormat,
  filmFormat,
  filmOffered,
  filmTier,
  getEventCurrency,
  isEventSlug,
  otherFilmFormat,
} from '@genfeedai/contracts/constants';
import { WORKFLOW_CATALOG_SOURCE } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import { type Prisma, toPrismaJson } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

/**
 * Free previews for all visitors together in any 24 hours. Each one pays for an
 * image, so this bounds what rotating addresses and emails can cost.
 */
export const FREE_PREVIEWS_PER_DAY = 100;

@Traced()
@Injectable()
export class EventFilmsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: EventUploadsService,
    private readonly links: EventOrderLinkService,
    private readonly files: FilesClientService,
    private readonly worker: EventFilmFulfilmentService,
    private readonly logger: LoggerService,
  ) {}

  async preview(dto: FilmPreviewDto) {
    // tenant-scope-ignore: an optional source photo is scoped to the paid buyer's private token.
    const source = dto.photoOrderToken
      ? await this.prisma.eventOrder.findFirst({
          where: {
            tokenHash: this.links.hashToken(dto.photoOrderToken),
            slug: dto.slug,
            film: null,
            isDeleted: false,
            paidAt: { not: null },
            expiresAt: { gt: new Date() },
          },
          select: { sourceKey: true, email: true },
        })
      : null;
    if (dto.photoOrderToken && !source) throw new NotFoundException('Order');
    const email = normalizeEventEmail(source?.email ?? dto.email ?? '');
    const ids = dto.uploadIds ?? [];
    if (
      !email ||
      !filmOffered(filmConfig(dto.slug), dto.filmType, dto.recipient) ||
      (source && ids.length) ||
      (ids.length > 1 && ids.length !== dto.names.length) ||
      (!source &&
        !ids.length &&
        dto.descriptions?.length !== dto.names.length) ||
      (dto.letter && dto.filmType === 'kids')
    )
      throw new BadRequestException('Check your film details.');
    const sourceKeys = source
      ? [source.sourceKey]
      : await Promise.all(
          ids.map(async (id) => {
            const upload = await this.uploads.findUsable(id);
            if (!upload)
              throw new BadRequestException('Upload your photo again.');
            return upload.storageKey;
          }),
        );
    const id = randomUUID();
    const expiresAt = new Date();
    expiresAt.setUTCFullYear(expiresAt.getUTCFullYear() + 1);
    // Serialize the budget check and insert, including concurrent requests on different hosts.
    await this.prisma.$transaction(async (tx) => {
      // sql-risk-audit: ignore raw-sql-review -- One parameterized transaction lock per normalized address, no rows scanned.
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${`film:${email}`}))`;
      // tenant-scope-ignore: count only preview requests by this normalized email.
      const count = await tx.eventOrder.count({
        where: {
          email,
          film: { isNot: null },
          createdAt: { gt: new Date(Date.now() - 86400_000) },
        },
      });
      if (count >= 3)
        throw new HttpException(
          'Preview limit reached',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      if (!source) await this.assertDailyCap(tx);
      const suppressed = await tx.eventFilm.findFirst({
        where: { order: { is: { email } }, unsubscribedAt: { not: null } },
        select: { unsubscribedAt: true },
      });
      // tenant-scope-ignore: anonymous order, private token only.
      await tx.eventOrder.create({
        data: {
          id,
          slug: dto.slug,
          email,
          locale: dto.locale,
          currency: getEventCurrency(dto.locale),
          expiresAt,
          tokenHash: this.links.tokenHashFor(id),
          sourceKey: sourceKeys[0] ?? '',
          attribution: toPrismaJson({ ...dto.attribution }),
          film: {
            create: {
              unsubscribedAt: suppressed?.unsubscribedAt,
              catalogCommit: WORKFLOW_CATALOG_SOURCE.commit,
              names: dto.names.map((name) => name.trim()),
              filmType: dto.filmType,
              format: dto.format,
              styleKey: filmStyleKey(dto.slug, dto.filmType),
              recipient: dto.recipient,
              letter: dto.letter?.trim(),
              sourceKeys,
              tier: dto.tier,
              answers: toPrismaJson({
                answers: dto.answers,
                descriptions: dto.descriptions ?? [],
                pets: filmPetsSchema.parse(dto.pets),
                narrator: dto.narrator,
              }),
            },
          },
        },
      });
    });
    this.worker.start(id);
    return { token: this.links.tokenFor(id) };
  }

  /** Counts under one shared lock, held until the new order is committed. */
  private async assertDailyCap(tx: Prisma.TransactionClient): Promise<void> {
    // sql-risk-audit: ignore raw-sql-review -- One constant transaction lock, no rows scanned.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('film-previews'))`;
    // tenant-scope-ignore: anonymous previews are capped across every visitor.
    const previews = await tx.eventOrder.count({
      where: {
        film: { isNot: null },
        paidAt: null,
        createdAt: { gt: new Date(Date.now() - 86400_000) },
      },
    });
    if (previews < FREE_PREVIEWS_PER_DAY) return;
    this.logger.error('Free film previews reached the daily cap', {
      cap: FREE_PREVIEWS_PER_DAY,
    });
    throw new HttpException(
      'Preview limit reached',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private async find(token: string) {
    // tenant-scope-ignore: scoped to the unexpired private film token.
    const order = await this.prisma.eventOrder.findFirst({
      where: {
        tokenHash: this.links.hashToken(token),
        expiresAt: { gt: new Date() },
        isDeleted: false,
      },
      include: {
        film: { include: { items: { orderBy: { position: 'asc' } } } },
      },
    });
    if (!order?.film || !isEventSlug(order.slug))
      throw new NotFoundException('Film');
    return { ...order, slug: order.slug, film: order.film };
  }

  async view(token: string, sessionId?: string): Promise<EventFilmView> {
    const order = await this.find(token);
    const { film } = order;
    if (film.nextRunAt && film.nextRunAt <= new Date())
      this.worker.start(order.id);
    const sign = (key: string) =>
      this.files.getPresignedDownloadUrlForObjectKey(key, 3600);
    const file = async (kind: string, position = 0) => {
      const item = film.items.find(
        (row) => row.kind === kind && row.position === position,
      );
      return item?.storageKey ? sign(item.storageKey) : undefined;
    };
    const paid = Boolean(order.paidAt);
    const format = filmFormat(film.format);
    // A finished film stays on the page while the other format is being made.
    const video = (key: FilmFormat) =>
      paid
        ? file(FILM_ITEM_KINDS[key].render, filmEdition(film.addons))
        : undefined;
    const videoUrl = await video(format);
    const purchase =
      paid && typeof sessionId === 'string' && sessionId.length <= 255
        ? await this.prisma.eventOrderCheckout.findFirst({
            where: {
              orderId: order.id,
              stripeSessionId: sessionId,
              status: 'paid',
            },
            select: { amountCents: true, filmAddons: true },
          })
        : null;
    const files: EventFilmView['files'] = {};
    if (paid) {
      for (const key of ['book', 'radio', 'song', 'print'] as const) {
        if (key === 'print' || videoUrl) files[key] = await file(key);
      }
    }
    const scenes =
      paid && film.phase === 'review'
        ? await Promise.all(
            film.items
              .filter((row) => row.kind === 'still')
              .map(async (row) => ({
                id: row.id,
                narration: row.narration ?? '',
                url: await sign(row.storageKey ?? ''),
              })),
          )
        : undefined;
    return {
      slug: order.slug,
      paid,
      names: film.names,
      purchase: purchase
        ? {
            amountCents: purchase.amountCents,
            addons: FILM_ADDONS.filter((k) => purchase.filmAddons.includes(k)),
          }
        : undefined,
      amountCents: order.amountCents,
      currency: getEventCurrency(order.locale),
      tier: filmTier(film.tier),
      filmType: FILM_TYPES.find((type) => type === film.filmType) ?? 'couple',
      addons: FILM_ADDONS.filter((key) => film.addons.includes(key)),
      extraPeople: Math.max(0, film.names.length - 2),
      pets: filmPets(film.answers).map((pet) => pet.name),
      hasLetter: Boolean(film.letter),
      format,
      phase: film.phase,
      unsubscribed: Boolean(film.unsubscribedAt),
      regenerations: film.regenerations,
      reviewUntil: film.reviewUntil?.toISOString(),
      scenes,
      files,
      failureKind: film.items.find((item) => item.failureKind)?.failureKind,
      posterUrl: await file('poster'),
      videoUrl,
      otherVideoUrl: await video(otherFilmFormat(format)),
      musicCredit: videoUrl ? filmScoreCredit(film) : undefined,
    };
  }

  async review(
    token: string,
    change: { lines: string[] } | { position: number },
  ) {
    const { film, id: orderId, paidAt } = await this.find(token);
    const rows = film.items.filter((i) => i.kind === 'still');
    if (
      !paidAt ||
      film.phase !== 'review' ||
      ('lines' in change
        ? change.lines.length !== rows.length
        : !rows[change.position])
    )
      throw new ConflictException('Review unavailable');
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const approve = 'lines' in change;
      // sql-risk-audit: ignore bulk-write-tenant-review -- Exclusive transition of this order's open review.
      const claim = await tx.eventFilm.updateMany({
        where: {
          orderId,
          phase: 'review',
          reviewUntil: { gt: now },
          ...(!approve ? { regenerations: { lt: 3 } } : {}),
        },
        data: approve
          ? { approvedAt: now, phase: 'render', nextRunAt: now }
          : {
              regenerations: { increment: 1 },
              phase: 'scenes',
              nextRunAt: now,
            },
      });
      if (!claim.count) throw new ConflictException('Review closed');
      if ('lines' in change) {
        for (const [index, row] of rows.entries())
          await tx.eventFilmItem.update({
            where: { id: row.id },
            data: { narration: change.lines[index].trim() },
          });
      } else {
        await tx.eventFilmItem.update({
          where: { id: rows[change.position].id },
          data: {
            storageKey: null,
            completedAt: null,
            predictionId: null,
            attempts: 0,
          },
        });
      }
    });
    this.worker.start(orderId);
  }

  async unsubscribe(token: string) {
    const { email } = await this.find(token);
    // sql-risk-audit: ignore bulk-write-tenant-review -- Stop only film reminders belonging to the token owner's address.
    await this.prisma.eventFilm.updateMany({
      where: { order: { is: { email } } },
      data: { unsubscribedAt: new Date(), reminderAt: null },
    });
  }
}
