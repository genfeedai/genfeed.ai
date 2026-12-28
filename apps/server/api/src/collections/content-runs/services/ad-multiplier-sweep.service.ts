import { AdMultiplierRunsService } from '@api/collections/content-runs/services/ad-multiplier-runs.service';
import { RUN_JOURNAL_LIVE_WINDOW_MS } from '@api/collections/content-runs/services/journaled-run-live-hold.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { AD_MULTIPLIER_RUN_CONTRACT } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const SWEEP_LIMIT = 50;

/**
 * Advances runs nobody is watching: it charges what finished, refunds what
 * failed, and starts the translations of an avatar that is ready.
 */
@Traced()
@Injectable()
export class AdMultiplierSweepService {
  /** Where the next sweep resumes, so a backlog cannot starve newer runs. */
  private cursor?: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: AdMultiplierRunsService,
    private readonly logger: LoggerService,
  ) {}

  async sweep(): Promise<number> {
    // tenant-scope-ignore: platform maintenance sweep — it must find unfinished ad multiplier runs across every organization, and each result carries its own organizationId so every later read and write stays scoped
    const candidates = await this.prisma.contentRun.findMany({
      orderBy: { id: 'asc' },
      select: { brandId: true, id: true, organizationId: true },
      take: SWEEP_LIMIT,
      where: {
        contract: AD_MULTIPLIER_RUN_CONTRACT,
        isDeleted: false,
        updatedAt: { gte: new Date(Date.now() - RUN_JOURNAL_LIVE_WINDOW_MS) },
        OR: (['pending', 'submitted'] as const).map((state) => ({
          config: { path: ['operations'], array_contains: [{ state }] },
        })),
        ...(this.cursor ? { id: { gt: this.cursor } } : {}),
      },
    });
    this.cursor =
      candidates.length < SWEEP_LIMIT ? undefined : candidates.at(-1)?.id;
    for (const { brandId, id, organizationId } of candidates) {
      if (!brandId) continue;
      try {
        await this.runs.advance(organizationId, brandId, id);
      } catch (error: unknown) {
        this.logger.error('Ad multiplier sweep failed for a run', error, {
          organizationId,
          runId: id,
        });
      }
    }
    return candidates.length;
  }
}
