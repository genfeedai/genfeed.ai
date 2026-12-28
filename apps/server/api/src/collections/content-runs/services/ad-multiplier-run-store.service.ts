import {
  type AdMultiplierStoredConfig,
  adMultiplierStoredConfigSchema,
} from '@api/collections/content-runs/services/ad-multiplier-state';
import {
  type BrandRemixRunRecord,
  RUN_SELECT,
} from '@api/collections/content-runs/services/brand-remix-runs.types';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ContentRunStatus } from '@genfeedai/contracts';
import {
  AD_MULTIPLIER_RUN_CONTRACT,
  type AdMultiplierRun,
  adMultiplierRunSchema,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import type { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Injectable } from '@nestjs/common';

const MUTATION_ATTEMPTS = 5;
const CREATE_ATTEMPTS = 3;
const PRISMA_SERIALIZATION_FAILURE = 'P2034';
const MAX_LISTED_RUNS = 50;

function toJson(config: AdMultiplierStoredConfig): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(config)) as Prisma.InputJsonValue;
}

/** The run as people see it, without its holds and claims. */
export function projectAdMultiplierRun(
  record: BrandRemixRunRecord,
): AdMultiplierRun {
  const config = adMultiplierStoredConfigSchema.parse(record.config);
  return adMultiplierRunSchema.parse({
    id: record.id,
    organizationId: record.organizationId,
    brandId: record.brandId,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    selection: config.selection,
    model: config.model,
    versions: config.operations.map(
      ({
        actorUserId: _actorUserId,
        claimedAt: _claimedAt,
        isSoundRestored: _isSoundRestored,
        reservationId: _reservationId,
        soundAttempts: _soundAttempts,
        voicedSound: _voicedSound,
        ...version
      }) => version,
    ),
  });
}

/** Stores ad multiplier runs; every read is scoped to organization and brand. */
@Traced()
@Injectable()
export class AdMultiplierRunStoreService {
  constructor(private readonly prisma: PrismaService) {}

  /** The run this request already started, if any. */
  async findStarted(
    organizationId: string,
    brandId: string,
    userId: string,
    request: Pick<AdMultiplierStoredConfig, 'clientRequestId' | 'inputHash'>,
    client: Pick<PrismaService, 'contentRun'> = this.prisma,
  ): Promise<string | undefined> {
    const existing = await client.contentRun.findFirst({
      select: { config: true, id: true },
      where: scopedWhere(organizationId, {
        brandId,
        clientRequestId: request.clientRequestId,
        contract: AD_MULTIPLIER_RUN_CONTRACT,
        createdByUserId: userId,
      }),
    });
    if (!existing) return undefined;
    const saved = adMultiplierStoredConfigSchema.parse(existing.config);
    if (saved.inputHash !== request.inputHash)
      throw new ConflictException(
        'This request ID already started a different run.',
      );
    return existing.id;
  }

  /** One run per request id: a repeated request returns the first run. */
  async create(
    organizationId: string,
    brandId: string,
    config: AdMultiplierStoredConfig,
  ): Promise<{ isNew: boolean; runId: string }> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            const startedRunId = await this.findStarted(
              organizationId,
              brandId,
              config.createdByUserId,
              config,
              transaction,
            );
            if (startedRunId) return { isNew: false, runId: startedRunId };
            const { id } = await transaction.contentRun.create({
              select: { id: true },
              data: {
                organizationId,
                brandId,
                isDeleted: false,
                status: ContentRunStatus.PENDING,
                config: toJson(config),
              },
            });
            return { isNew: true, runId: id };
          },
          { isolationLevel: 'Serializable' },
        );
      } catch (error: unknown) {
        if (
          (error as { code?: string }).code !== PRISMA_SERIALIZATION_FAILURE ||
          attempt >= CREATE_ATTEMPTS
        )
          throw error;
      }
    }
  }

  async read(organizationId: string, brandId: string, runId: string) {
    const record = await this.prisma.contentRun.findFirst({
      select: RUN_SELECT,
      where: scopedWhere(organizationId, {
        brandId,
        id: runId,
        contract: AD_MULTIPLIER_RUN_CONTRACT,
      }),
    });
    if (!record) throw new NotFoundException('Ad multiplier run', runId);
    return {
      record,
      config: adMultiplierStoredConfigSchema.parse(record.config),
    };
  }

  async listForSource(
    organizationId: string,
    brandId: string,
    sourceVideoId: string,
  ): Promise<AdMultiplierRun[]> {
    const records = await this.prisma.contentRun.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: RUN_SELECT,
      take: MAX_LISTED_RUNS,
      where: scopedWhere(organizationId, {
        brandId,
        contract: AD_MULTIPLIER_RUN_CONTRACT,
        config: {
          path: ['selection', 'sourceVideoId'],
          equals: sourceVideoId,
        },
      }),
    });
    return records.map(projectAdMultiplierRun);
  }

  /**
   * Compare-and-set on the whole run, retried on concurrent writes. A change
   * that returns undefined writes nothing, and the result says so.
   */
  async mutate(
    organizationId: string,
    brandId: string,
    runId: string,
    change: (
      config: AdMultiplierStoredConfig,
    ) => AdMultiplierStoredConfig | undefined,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < MUTATION_ATTEMPTS; attempt++) {
      const { config, record } = await this.read(
        organizationId,
        brandId,
        runId,
      );
      const changed = change(config);
      if (!changed) return false;
      const next = adMultiplierStoredConfigSchema.parse({
        ...changed,
        revision: config.revision + 1,
      });
      const result = await this.prisma.contentRun.updateMany({
        where: scopedWhere(organizationId, {
          brandId,
          id: runId,
          config: { equals: record.config as Prisma.InputJsonValue },
        }),
        data: { config: toJson(next) },
      });
      if (result.count === 1) return true;
    }
    throw new ConflictException('These versions are busy. Retry shortly.');
  }
}
