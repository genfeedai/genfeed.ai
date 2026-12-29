import { randomUUID } from 'node:crypto';
import { GENERATION_CANCELLED_BY_USER } from '@api/collections/ingredients/constants/generation-cancellation.constants';
import {
  INGREDIENT_PROCESSING_TIMEOUT_ERROR,
  INGREDIENT_TIMEOUT_RECOVERY_WINDOW_MS,
} from '@api/collections/ingredients/constants/processing-timeout.constants';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import { isWithinFundedFalDuration } from '@api/helpers/utils/credits/fal-output-duration.util';
import { workflowExecutionGenerationBillingSchema } from '@api/helpers/utils/credits/workflow-generation-billing.schema';
import {
  isWorkflowProviderAuthorized,
  workflowQuotedProvider,
} from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type { IFileMetadata } from '@genfeedai/contracts/interfaces';
import type { WorkflowGenerationNodeAllocation } from '@genfeedai/contracts/interfaces/billing';
import {
  Prisma,
  type WorkflowNodeContinuation,
  WorkflowNodeContinuationStatus,
} from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const INGESTION_LEASE_MS = 15 * 60 * 1000;
/** Suppliers whose accepted videos the shared poll queue reads and stores. */
const POLLED_VIDEO_PROVIDERS = ['beatapi', 'fal', 'fliq', 'heygen'];
const OUTPUT_URL_PREFIX = 'https://';
/**
 * When the oldest timed-out video the recovery sweep still asks about was made.
 * A timeout is a guess until then; after it no answer can arrive any more.
 */
const recoveryStart = () =>
  new Date(Date.now() - INGREDIENT_TIMEOUT_RECOVERY_WINDOW_MS);
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Finishes the workflow step of an accepted polled video. A job reference waits
 * for the poll queue to store or fail the output; an accepted output URL is
 * ingested here, again after a file failure. Neither is ever submitted again.
 */
@Traced()
@Injectable()
export class WorkflowFalOutputFinalizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly continuations: WorkflowNodeContinuationService,
    private readonly files: FilesClientService,
    private readonly webhooks: WebhooksService,
    private readonly metadata: MetadataService,
    private readonly logger: LoggerService,
  ) {}

  private async verifyStoredOutput(
    uploaded: Pick<
      IFileMetadata,
      's3Key' | 'width' | 'height' | 'duration' | 'size'
    >,
    ceiling: {
      width?: number;
      height?: number;
      duration?: number;
      framesPerSecond?: number;
    },
    identity: {
      continuationId: string;
      organizationId: string;
      ingredientId: string;
      externalId: string;
      metadataId: string;
    },
  ): Promise<void> {
    if (!uploaded.s3Key)
      throw new Error('Accepted Fal output has no stored object identity');
    const url = await this.files.getPresignedDownloadUrlForObjectKey(
      uploaded.s3Key,
    );
    const before = await this.files.fingerprintMedia(url);
    const probe = await this.files.probeMediaFromUrl(url, 'video');
    const after = await this.files.fingerprintMedia(url);
    if (
      before.assetHash !== after.assetHash ||
      before.sizeBytes !== after.sizeBytes ||
      probe.sizeBytes !== after.sizeBytes ||
      !probe.width ||
      !probe.height ||
      !probe.durationSeconds ||
      !probe.frameRate ||
      probe.width !== uploaded.width ||
      probe.height !== uploaded.height ||
      probe.durationSeconds !== uploaded.duration ||
      after.sizeBytes !== uploaded.size
    )
      throw new Error(
        'Accepted Fal output has no matching stable stored video',
      );
    if (
      (ceiling.width !== undefined && probe.width > ceiling.width) ||
      (ceiling.height !== undefined && probe.height > ceiling.height) ||
      (ceiling.duration !== undefined &&
        !isWithinFundedFalDuration(probe.durationSeconds, ceiling.duration)) ||
      (ceiling.framesPerSecond !== undefined &&
        probe.frameRate > ceiling.framesPerSecond)
    )
      throw new Error('Accepted Fal output exceeds its funded quantities');
    await this.continuations.recordFalOutputMeasurement({
      continuationId: identity.continuationId,
      organizationId: identity.organizationId,
      ingredientId: identity.ingredientId,
      externalId: identity.externalId,
      measurement: {
        width: probe.width,
        height: probe.height,
        duration: probe.durationSeconds,
        framesPerSecond: probe.frameRate,
        assetHash: after.assetHash,
        sizeBytes: after.sizeBytes,
        assetKey: uploaded.s3Key,
      },
    });
    await this.metadata.patch(
      identity.metadataId,
      new MetadataEntity({ fps: probe.frameRate }),
    );
  }

  private async releaseIngestionLease(
    continuationId: string,
    organizationId: string,
    leaseId: string,
  ): Promise<void> {
    try {
      const current = await this.prisma.workflowNodeContinuation.findFirst({
        select: { providerResult: true },
        where: { id: continuationId, organizationId },
      });
      const { falOutputIngestion: _lease, ...result } = record(
        current?.providerResult,
      );
      await this.prisma.workflowNodeContinuation.updateMany({
        where: {
          id: continuationId,
          organizationId: organizationId,
          providerResult: {
            path: ['falOutputIngestion', 'leaseId'],
            equals: leaseId,
          },
        },
        data: { providerResult: result as Prisma.InputJsonValue },
      });
    } catch (error: unknown) {
      this.logger.error(
        'Workflow Fal ingestion lease release remains recoverable',
        error,
        { continuationId, organizationId },
      );
    }
  }

  async reconcile(): Promise<void> {
    // tenant-scope-ignore: bounded platform backstop discovers persisted owners, then each attempt reloads that exact tenant.
    const rows = await this.prisma.workflowNodeContinuation.findMany({
      select: { id: true, organizationId: true },
      take: 100,
      orderBy: { updatedAt: 'asc' },
      where: {
        provider: { in: POLLED_VIDEO_PROVIDERS },
        actionId: 'videoGen',
        externalId: { not: null },
        status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
        OR: [
          { externalId: { startsWith: OUTPUT_URL_PREFIX } },
          { ingredient: { is: { isDeleted: true } } },
          {
            ingredient: {
              is: {
                OR: [
                  {
                    status: {
                      in: [
                        IngredientStatus.GENERATED,
                        IngredientStatus.VALIDATED,
                      ],
                    },
                  },
                  {
                    status: IngredientStatus.FAILED,
                    OR: [
                      { generationError: null },
                      {
                        generationError: {
                          not: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
                        },
                      },
                      { createdAt: { lt: recoveryStart() } },
                    ],
                  },
                ],
              },
            },
          },
        ],
      },
    });
    for (const row of rows) await this.finalize(row.id, row.organizationId);
  }

  /**
   * Deleting a video before it is stored cancels it: nobody reads it any more.
   * It is closed like any other cancel, so restoring it from the trash brings
   * back a cancelled video, not one that is still expected. A video that was
   * stored first keeps its state, and with it its charge.
   */
  private async cancelDeletedOutput(
    ingredientId: string,
    organizationId: string,
  ): Promise<void> {
    await this.prisma.ingredient.updateMany({
      data: {
        generationError: GENERATION_CANCELLED_BY_USER,
        status: IngredientStatus.FAILED,
      },
      where: {
        id: ingredientId,
        isDeleted: true,
        OR: [
          { status: IngredientStatus.PROCESSING },
          {
            generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
            status: IngredientStatus.FAILED,
          },
        ],
        organizationId,
      },
    });
  }

  /**
   * Where the poll queue left a video the supplier accepted as a job. It only
   * still reads one that is processing, or that timed out inside the recovery
   * window; every other failure, a user's cancel included, is final.
   */
  private async readPolledOutput(
    ingredientId: string,
    organizationId: string,
  ): Promise<
    { state: 'stored' | 'waiting' } | { error: string; state: 'failed' }
  > {
    // tenant-scope-ignore: scoped by organizationId; a deleted output still ends its step
    const output = await this.prisma.ingredient.findFirst({
      select: { createdAt: true, generationError: true, status: true },
      where: { id: ingredientId, organizationId },
    });
    if (!output || output.status === IngredientStatus.PROCESSING)
      return { state: 'waiting' };
    if (output.status !== IngredientStatus.FAILED) return { state: 'stored' };
    const error = output.generationError ?? 'Video generation failed';
    return error === INGREDIENT_PROCESSING_TIMEOUT_ERROR &&
      output.createdAt >= recoveryStart()
      ? { state: 'waiting' }
      : { error, state: 'failed' };
  }

  private async assertStored(
    ingredientId: string,
    organizationId: string,
  ): Promise<void> {
    // tenant-scope-ignore: scoped by organizationId; a stored output is charged even after it was deleted
    const stored = await this.prisma.ingredient.findFirst({
      select: { s3Key: true, status: true },
      where: {
        id: ingredientId,
        organizationId,
        category: IngredientCategory.VIDEO,
      },
    });
    if (
      !stored?.s3Key ||
      (stored.status !== IngredientStatus.GENERATED &&
        stored.status !== IngredientStatus.VALIDATED)
    )
      throw new Error('Accepted Fal output has not completed storage');
  }

  /** The funded step this output belongs to, run by a supplier its quote names. */
  private findAuthorizedAllocation(
    generationBilling: unknown,
    row: {
      actionId: string;
      executionId: string;
      nodeId: string;
      organizationId: string;
      provider: string;
    },
  ): WorkflowGenerationNodeAllocation {
    const { manifest } =
      workflowExecutionGenerationBillingSchema.parse(generationBilling);
    const allocation = manifest.allocations.find(
      (item) =>
        item.nodeId === row.nodeId &&
        item.actionId === row.actionId &&
        isWorkflowProviderAuthorized(item, row.provider),
    );
    if (
      !allocation ||
      manifest.executionId !== row.executionId ||
      manifest.organizationId !== row.organizationId
    )
      throw new Error('Accepted Fal output has no matching funded operation');
    return allocation;
  }

  /**
   * Ends a wait that has nothing to store: the output was cancelled or failed,
   * or it is still being made. Null when there is an output to store.
   */
  private async settleWithoutStoring(
    row: Pick<
      WorkflowNodeContinuation,
      'externalId' | 'id' | 'ingredientId' | 'provider'
    >,
    organizationId: string,
  ): Promise<boolean | null> {
    await this.cancelDeletedOutput(row.ingredientId, organizationId);
    const polled = await this.readPolledOutput(
      row.ingredientId,
      organizationId,
    );
    const isCancelled =
      polled.state === 'failed' &&
      polled.error === GENERATION_CANCELLED_BY_USER;
    if (row.externalId?.startsWith(OUTPUT_URL_PREFIX) && !isCancelled)
      return null;
    if (polled.state === 'waiting') return false;
    if (polled.state !== 'failed') return null;
    await this.continuations.recordProviderSettlement({
      error: polled.error,
      identity: { continuationId: row.id, organizationId },
      provider: row.provider,
      providerResult: { externalId: row.externalId },
      succeeded: false,
    });
    return true;
  }

  async finalize(
    continuationId: string,
    organizationId: string,
  ): Promise<boolean> {
    const row = await this.prisma.workflowNodeContinuation.findFirst({
      where: {
        id: continuationId,
        organizationId: organizationId,
        provider: { in: POLLED_VIDEO_PROVIDERS },
        actionId: 'videoGen',
        status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
      },
    });
    if (!row?.externalId) return false;
    const { provider } = row;
    const original = record(row.providerResult);
    if (
      provider === 'fal' &&
      record(original.acceptedFalOutput).externalId !== row.externalId
    )
      return false;
    const isOutputUrl = row.externalId.startsWith(OUTPUT_URL_PREFIX);
    const settled = await this.settleWithoutStoring(row, organizationId);
    if (settled !== null) return settled;
    const lease = record(original.falOutputIngestion);
    if (
      typeof lease.startedAt === 'string' &&
      Date.now() - Date.parse(lease.startedAt) < INGESTION_LEASE_MS
    )
      return false;
    const leaseId = randomUUID();
    const claimed = await this.prisma.workflowNodeContinuation.updateMany({
      where: {
        id: row.id,
        organizationId: organizationId,
        status: row.status,
        updatedAt: row.updatedAt,
      },
      data: {
        providerResult: {
          ...original,
          falOutputIngestion: { leaseId, startedAt: new Date().toISOString() },
        } as Prisma.InputJsonValue,
      },
    });
    if (claimed.count !== 1) return false;
    try {
      // tenant-scope-ignore: scoped by organizationId; a stored output is charged even after it was deleted
      const artifact = await this.prisma.ingredient.findFirst({
        include: { metadata: true },
        where: {
          id: row.ingredientId,
          organizationId: organizationId,
          category: IngredientCategory.VIDEO,
        },
      });
      const execution = await this.prisma.workflowExecution.findFirst({
        select: { generationBilling: true },
        where: {
          id: row.executionId,
          organizationId: organizationId,
          workflowVersionId: row.workflowVersionId,
          isDeleted: false,
        },
      });
      if (!artifact?.metadata || !execution)
        throw new Error('Accepted Fal output owner is unavailable');
      const artifactMetadata = artifact.metadata;
      const acceptedExternalId = row.externalId;
      const allocation = this.findAuthorizedAllocation(
        execution.generationBilling,
        row,
      );
      const isMeasured =
        provider === 'fal' && workflowQuotedProvider(allocation) === 'fal';
      const verify = async (
        uploaded: Pick<
          IFileMetadata,
          's3Key' | 'width' | 'height' | 'duration' | 'size'
        >,
      ): Promise<void> => {
        if (!isMeasured) return;
        await this.verifyStoredOutput(
          uploaded,
          allocation.dispatch.quantities,
          {
            continuationId,
            organizationId,
            ingredientId: row.ingredientId,
            externalId: acceptedExternalId,
            metadataId: artifactMetadata.id,
          },
        );
      };
      if (isOutputUrl && artifact.status === IngredientStatus.PROCESSING) {
        await this.webhooks.processMediaForIngredient(
          row.ingredientId,
          IngredientCategory.VIDEO,
          row.externalId,
          row.externalId,
          { beforeFinalize: verify },
        );
      } else if (
        artifact.status === IngredientStatus.GENERATED ||
        artifact.status === IngredientStatus.VALIDATED
      ) {
        await verify({
          s3Key: artifact.s3Key ?? undefined,
          width: artifactMetadata.width,
          height: artifactMetadata.height,
          duration: artifactMetadata.duration,
          size: artifactMetadata.size,
        });
      } else throw new Error('Accepted Fal output is no longer finalizable');
      await this.assertStored(row.ingredientId, organizationId);
      await this.continuations.recordProviderSettlement({
        identity: { continuationId, organizationId },
        provider,
        providerResult: { externalId: row.externalId },
        succeeded: true,
      });
      return true;
    } catch (error: unknown) {
      this.logger.error(
        'Workflow Fal output ingestion remains recoverable',
        error,
        { continuationId, organizationId },
      );
      return false;
    } finally {
      await this.releaseIngestionLease(continuationId, organizationId, leaseId);
    }
  }
}
