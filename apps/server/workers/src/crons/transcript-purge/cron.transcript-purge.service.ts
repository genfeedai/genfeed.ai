import { scopedWhere } from '@api/index';
import { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable } from '@nestjs/common';
import { TRANSCRIPT_PURGE_RETENTION_DAYS } from '@workers/crons/transcript-purge/transcript-purge.constants';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const THREAD_PURGE_BATCH_SIZE = 500;
const EMPTY_JSON = {} as Prisma.InputJsonValue;

const EXPIRED_THREAD_WIPE = {
  config: EMPTY_JSON,
  systemPrompt: null,
  title: null,
} as const;

const EXPIRED_MESSAGE_WIPE = {
  content: null,
  metadata: Prisma.DbNull,
  toolCalls: Prisma.DbNull,
  toolResults: Prisma.DbNull,
} as const;

export type TranscriptPurgeTotals = {
  agentMessages: number;
  agentThreadEvents: number;
  agentThreadSnapshots: number;
  agentThreads: number;
  organizations: number;
  threadContextStates: number;
};

/**
 * Time-bounded wipe of prompt/transcript text on soft-deleted agent rows.
 *
 * Live (`isDeleted: false`) threads stay intact so conversation history still
 * works. Tombstone instant is `updatedAt` (there is no `deletedAt`). Follow-up
 * from ADR prompt-moderation stance (#3012) / issue #3030.
 */
@Injectable()
export class CronTranscriptPurgeService {
  private readonly context = 'CronTranscriptPurgeService';

  constructor(
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
  ) {}

  async purgeExpiredTranscripts(
    now = new Date(),
  ): Promise<TranscriptPurgeTotals> {
    const cutoff = CronTranscriptPurgeService.cutoffFrom(now);
    const organizationIds = await this.listOrganizationIds(cutoff);
    const totals = emptyTotals();
    totals.organizations = organizationIds.length;

    for (const organizationId of organizationIds) {
      try {
        const purged = await this.purgeOrganization(organizationId, cutoff);
        addTotals(totals, purged);
      } catch (error: unknown) {
        this.logger.error('Transcript purge failed for organization', {
          context: this.context,
          error: getErrorMessage(error),
          organizationId,
        });
      }
    }

    this.logger.log('CronTranscriptPurgeService completed', {
      ...totals,
      context: this.context,
      cutoff: cutoff.toISOString(),
      retentionDays: TRANSCRIPT_PURGE_RETENTION_DAYS,
    });

    return totals;
  }

  static cutoffFrom(now: Date): Date {
    return new Date(
      now.getTime() - TRANSCRIPT_PURGE_RETENTION_DAYS * MS_PER_DAY,
    );
  }

  private async listOrganizationIds(cutoff: Date): Promise<string[]> {
    const expiredTombstone = {
      isDeleted: true,
      updatedAt: { lt: cutoff },
    };

    const [threads, messages, events, snapshots, contexts] = await Promise.all([
      // tenant-scope-ignore: retention discovery lists the organizations that hold expired tombstones; the purge then runs for one organization at a time
      this.prisma.agentThread.findMany({
        distinct: ['organizationId'],
        select: { organizationId: true },
        where: expiredTombstone,
      }),
      // tenant-scope-ignore: retention discovery lists the organizations that hold expired tombstones; the purge then runs for one organization at a time
      this.prisma.agentMessage.findMany({
        distinct: ['organizationId'],
        select: { organizationId: true },
        where: expiredTombstone,
      }),
      // tenant-scope-ignore: retention discovery lists the organizations that hold expired tombstones; the purge then runs for one organization at a time
      this.prisma.agentThreadEvent.findMany({
        distinct: ['organizationId'],
        select: { organizationId: true },
        where: expiredTombstone,
      }),
      // tenant-scope-ignore: retention discovery lists the organizations that hold expired tombstones; the purge then runs for one organization at a time
      this.prisma.agentThreadSnapshot.findMany({
        distinct: ['organizationId'],
        select: { organizationId: true },
        where: expiredTombstone,
      }),
      // tenant-scope-ignore: retention discovery lists the organizations that hold expired tombstones; the purge then runs for one organization at a time
      this.prisma.threadContextState.findMany({
        distinct: ['organizationId'],
        select: { organizationId: true },
        where: expiredTombstone,
      }),
    ]);

    return [
      ...new Set(
        [...threads, ...messages, ...events, ...snapshots, ...contexts].map(
          (row) => row.organizationId,
        ),
      ),
    ];
  }

  private async purgeOrganization(
    organizationId: string,
    cutoff: Date,
  ): Promise<Omit<TranscriptPurgeTotals, 'organizations'>> {
    const expiredRow = scopedWhere(organizationId, {
      isDeleted: true,
      updatedAt: { lt: cutoff },
    });
    return this.prisma.$transaction(
      async (tx) => {
        const [
          expiredMessages,
          expiredEvents,
          expiredSnapshots,
          expiredContexts,
        ] = await Promise.all([
          tx.agentMessage.updateMany({
            data: EXPIRED_MESSAGE_WIPE,
            where: expiredRow,
          }),
          tx.agentThreadEvent.updateMany({
            data: { data: Prisma.DbNull },
            where: expiredRow,
          }),
          tx.agentThreadSnapshot.updateMany({
            data: { data: EMPTY_JSON },
            where: expiredRow,
          }),
          tx.threadContextState.updateMany({
            data: { data: EMPTY_JSON },
            where: expiredRow,
          }),
        ]);
        const totals = {
          agentMessages: expiredMessages.count,
          agentThreadEvents: expiredEvents.count,
          agentThreadSnapshots: expiredSnapshots.count,
          agentThreads: 0,
          threadContextStates: expiredContexts.count,
        };
        let afterId: string | undefined;

        while (true) {
          // tenant-scope-ignore: organizationId is a key of expiredRow, spread here; the ternary only pages the thread ids
          const threads = await tx.agentThread.findMany({
            orderBy: { id: 'asc' },
            select: { id: true },
            take: THREAD_PURGE_BATCH_SIZE,
            where: {
              ...expiredRow,
              ...(afterId ? { id: { gt: afterId } } : {}),
            },
          });
          if (threads.length === 0) break;

          const threadIds = threads.map((thread) => thread.id);
          const expiredThreadChildren = {
            organizationId,
            threadId: { in: threadIds },
          };
          const [
            expiredThreads,
            threadMessages,
            threadEvents,
            threadSnapshots,
            threadContexts,
          ] = await Promise.all([
            tx.agentThread.updateMany({
              data: EXPIRED_THREAD_WIPE,
              where: { ...expiredRow, id: { in: threadIds } },
            }),
            // tenant-scope-ignore: a purge wipes the tombstoned children of the selected threads of this organization; deleted rows are the target
            tx.agentMessage.updateMany({
              data: EXPIRED_MESSAGE_WIPE,
              where: expiredThreadChildren,
            }),
            // tenant-scope-ignore: a purge wipes the tombstoned children of the selected threads of this organization; deleted rows are the target
            tx.agentThreadEvent.updateMany({
              data: { data: Prisma.DbNull },
              where: expiredThreadChildren,
            }),
            // tenant-scope-ignore: a purge wipes the tombstoned children of the selected threads of this organization; deleted rows are the target
            tx.agentThreadSnapshot.updateMany({
              data: { data: EMPTY_JSON },
              where: expiredThreadChildren,
            }),
            // tenant-scope-ignore: a purge wipes the tombstoned children of the selected threads of this organization; deleted rows are the target
            tx.threadContextState.updateMany({
              data: { data: EMPTY_JSON },
              where: expiredThreadChildren,
            }),
          ]);
          totals.agentMessages += threadMessages.count;
          totals.agentThreadEvents += threadEvents.count;
          totals.agentThreadSnapshots += threadSnapshots.count;
          totals.agentThreads += expiredThreads.count;
          totals.threadContextStates += threadContexts.count;

          if (threads.length < THREAD_PURGE_BATCH_SIZE) break;
          afterId = threads[threads.length - 1].id;
        }

        return totals;
      },
      { maxWait: 10_000, timeout: 180_000 },
    );
  }
}

function emptyTotals(): TranscriptPurgeTotals {
  return {
    agentMessages: 0,
    agentThreadEvents: 0,
    agentThreadSnapshots: 0,
    agentThreads: 0,
    organizations: 0,
    threadContextStates: 0,
  };
}

function addTotals(
  target: TranscriptPurgeTotals,
  increment: Omit<TranscriptPurgeTotals, 'organizations'>,
): void {
  target.agentMessages += increment.agentMessages;
  target.agentThreadEvents += increment.agentThreadEvents;
  target.agentThreadSnapshots += increment.agentThreadSnapshots;
  target.agentThreads += increment.agentThreads;
  target.threadContextStates += increment.threadContextStates;
}
