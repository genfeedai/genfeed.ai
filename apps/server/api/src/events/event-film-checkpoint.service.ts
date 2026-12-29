import { ProviderGenerationFailedError } from '@api/collections/ingredients/errors/provider-generation-failed.error';
import { classifyEventFailure } from '@api/events/event-failure-kind.util';
import type {
  FilmOrder,
  FilmResult,
} from '@api/events/event-film-media.service';
import type { FilmAction } from '@api/events/event-film-workflow';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { EventFilmItem } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export type FilmStep = Parameters<FilmAction>[0];

/** Steps whose stored id is a paid provider job, not a render of our own. */
const PROVIDER_JOB_ACTIONS = new Set(['imageGen', 'videoGen']);

@Traced()
@Injectable()
export class EventFilmCheckpointService {
  constructor(private readonly prisma: PrismaService) {}

  async run(
    order: FilmOrder,
    step: FilmStep,
    kind: string,
    produce: (
      item: EventFilmItem,
      onSubmitted: (id: string) => Promise<void>,
    ) => Promise<FilmResult>,
    position = step.position,
  ) {
    const { workflowKey, nodeId, runId } = step;
    const orderId = order.id;
    const key = { orderId, kind, position };
    let item = await this.prisma.eventFilmItem.upsert({
      where: { orderId_kind_position: key },
      create: { ...key, workflowKey, runId, nodeId },
      update: {},
    });
    if (item.failureKind) throw new Error('Film step failed');
    for (let isRetry = false; !item.completedAt; isRetry = true) {
      const where = { id: item.id };
      try {
        const result = await produce(item, async (predictionId) => {
          item = await this.prisma.eventFilmItem.update({
            where,
            data: { predictionId },
          });
        });
        item = await this.prisma.$transaction(async (tx) => {
          const row = await tx.eventFilmItem.update({
            where: { ...where, completedAt: null },
            data: {
              ...result,
              costCents: { increment: result.costCents },
              completedAt: new Date(),
            },
          });
          // tenant-scope-ignore: one platform-paid event order, no organization credits.
          await tx.eventOrder.update({
            where: { id: orderId, isDeleted: false },
            data: { costCents: { increment: result.costCents } },
          });
          return row;
        });
      } catch (error) {
        const reason = classifyEventFailure(
          error instanceof Error ? error.message : String(error),
        );
        // Only a refused photo is final. Anything else may be an outage, so the
        // step stays open and the film tries it again later.
        const failureKind = reason === 'photo' ? reason : null;
        item = await this.prisma.eventFilmItem.update({
          where: { ...where, completedAt: null },
          data: {
            attempts: { increment: 1 },
            failureKind,
            // A provider job that has not ended without an output is resumed.
            predictionId:
              PROVIDER_JOB_ACTIONS.has(step.action) &&
              !(error instanceof ProviderGenerationFailedError)
                ? item.predictionId
                : null,
          },
        });
        if (failureKind || isRetry) throw error;
      }
    }
    const index = order.film.items.findIndex((row) => row.id === item.id);
    if (index < 0) order.film.items.push(item);
    else order.film.items[index] = item;
    return item;
  }
}
