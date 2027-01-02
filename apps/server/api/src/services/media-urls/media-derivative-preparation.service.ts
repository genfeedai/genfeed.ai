import { NotFoundException } from '@api/exceptions/not-found.exception';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import {
  hasMediaRecordAccess,
  MEDIA_DELIVERY_POLICY_VERSION,
  mediaSourceIdentity,
  protectedPreviewCategory,
  requireStoredMediaKey,
} from '@api/services/media-urls/media-delivery-policy.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isCloudDeployment } from '@genfeedai/config';
import type {
  MediaDeliveryJobData,
  MediaDeliveryScope,
  MediaVariantPurpose,
} from '@genfeedai/contracts/interfaces';
import { MEDIA_DELIVERY_QUEUE } from '@genfeedai/contracts/queue';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { ForbiddenException, Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { isAxiosError } from 'axios';
import type { Queue } from 'bullmq';

const FAILED_RETRY_COOLDOWN_MS = 60_000;
const FILE_EXTENSION_PATTERN = /\.([a-z0-9]{2,5})$/i;

/** The stored original's own extension, or the category's usual one. */
function publicCopyExtension(
  source: { s3Key: string | null },
  category: 'images' | 'videos',
): string {
  const extension = FILE_EXTENSION_PATTERN.exec(source.s3Key ?? '')?.[1];
  return extension
    ? extension.toLowerCase()
    : category === 'images'
      ? 'png'
      : 'mp4';
}
const FILES_FAILURE_DETAIL_LIMIT = 300;

/**
 * The files service answers a refused render with a 4xx body that the axios
 * error message ("Request failed with status code 400") drops, so a failing
 * source cannot be diagnosed from Sentry. Keep the status and a bounded reason.
 */
function describeFilesFailure(error: unknown): Record<string, unknown> {
  if (!isAxiosError(error) || !error.response) return {};
  const { data, status } = error.response;
  const reason = isRecord(data) ? data.message : data;
  return {
    filesStatus: status,
    ...(typeof reason === 'string'
      ? { filesReason: reason.slice(0, FILES_FAILURE_DETAIL_LIMIT) }
      : {}),
  };
}

/** Producer plus durable variant state. Rendering is owned by the worker. */
@Traced()
@Injectable()
export class MediaDerivativePreparationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly issuer: AuthorizedMediaUrlService,
    private readonly files: FilesClientService,
    private readonly config: ConfigService,
    @InjectQueue(MEDIA_DELIVERY_QUEUE)
    private readonly queue: Queue<MediaDeliveryJobData>,
  ) {}

  /** Preparation only runs in Cloud with the issuer or preparation flag on. */
  isEnabled(): boolean {
    return (
      isCloudDeployment() &&
      (this.config.isAuthorizedMediaPreparationEnabled ||
        this.config.isAuthorizedMediaDeliveryEnabled)
    );
  }

  /** Public reads may enqueue one missing durable variant, never render inline. */
  async enqueuePublicMissing(
    ingredientIds: readonly string[],
    purpose: 'public-share' | 'public-og' | 'public-tile',
  ): Promise<void> {
    if (!this.isEnabled()) return;
    const sources = (
      await this.issuer.readPublicSources(ingredientIds.slice(0, 50))
    ).flatMap((source) =>
      source.organizationId && protectedPreviewCategory(source)
        ? [{ ...source, organizationId: source.organizationId }]
        : [],
    );
    if (sources.length === 0) return;
    // One read per organization, not one per media item: a public listing
    // carries up to 50 items, and a query each is an N+1 on every page view.
    const organizationIds = [
      ...new Set(sources.map((source) => source.organizationId)),
    ];
    const variants = (
      await Promise.all(
        organizationIds.map((organizationId) =>
          // sql-risk-audit: ignore unbounded-read -- Bounded by `ingredientId in`: the sources are capped at 50 per call, so at most one row per source and policy version returns.
          this.prisma.mediaDeliveryVariant.findMany({
            select: { ingredientId: true, sourceIdentity: true, state: true },
            where: {
              ingredientId: {
                in: sources
                  .filter((source) => source.organizationId === organizationId)
                  .map((source) => source.id),
              },
              isDeleted: false,
              organizationId,
              policyVersion: MEDIA_DELIVERY_POLICY_VERSION,
              purpose,
            },
          }),
        ),
      )
    ).flat();
    for (const source of sources) {
      const identity = mediaSourceIdentity(source);
      const existing = variants.find(
        (variant) =>
          variant.ingredientId === source.id &&
          variant.sourceIdentity === identity,
      );
      // A failed render needs explicit authenticated recovery, not perpetual public polling.
      if (!existing || existing.state === 'PENDING')
        await this.enqueue(source.organizationId, source.id, purpose);
    }
  }

  async prepare(
    scope: MediaDeliveryScope,
    ingredientIds: readonly string[],
    purpose: MediaVariantPurpose,
  ): Promise<void> {
    const sources = await this.issuer.readSources(
      scope.organizationId,
      ingredientIds,
    );
    if (
      sources.length !== new Set(ingredientIds).size ||
      sources.some((source) => !hasMediaRecordAccess(source, scope))
    ) {
      throw new NotFoundException('Media is unavailable');
    }
    if (
      purpose === 'public-social' ||
      (
        await Promise.all(
          sources.map((source) => this.issuer.hasPublicPermission(source)),
        )
      ).some((allowed) => !allowed)
    ) {
      throw new ForbiddenException(
        'This media has no public-delivery permission',
      );
    }
    await Promise.all(
      sources.map((source) =>
        this.enqueue(source.organizationId as string, source.id, purpose),
      ),
    );
  }

  /** Trusted ingestion hook. It does not create a request-selectable bypass. */
  async enqueue(
    organizationId: string,
    ingredientId: string,
    purpose: MediaVariantPurpose,
  ): Promise<void> {
    if (!this.isEnabled()) return;
    const [source] = await this.issuer.readSources(organizationId, [
      ingredientId,
    ]);
    if (!source) return;
    if (
      !(await this.issuer.hasPublicPermission(source)) ||
      purpose === 'public-social'
    ) {
      throw new ForbiddenException(
        'This media has no public-delivery permission',
      );
    }
    const sourceIdentity = mediaSourceIdentity(source);
    const category = protectedPreviewCategory(source);
    let isSupported =
      purpose === 'public-tile' ? category === 'videos' : Boolean(category);
    try {
      requireStoredMediaKey(source);
    } catch {
      isSupported = false;
    }
    const identity = {
      ingredientId,
      organizationId,
      policyVersion: MEDIA_DELIVERY_POLICY_VERSION,
      purpose,
      sourceIdentity,
    };
    const variant = await this.prisma.mediaDeliveryVariant.upsert({
      create: {
        ...identity,
        sourceKey: source.s3Key ?? '',
        sourceVersion: source.version,
        state: isSupported ? 'PENDING' : 'UNSUPPORTED',
      },
      update: {},
      where: {
        organizationId,
        isDeleted: false,
        organizationId_ingredientId_sourceIdentity_policyVersion_purpose:
          identity,
      },
    });
    if (
      !isSupported ||
      variant.state === 'READY' ||
      variant.state === 'UNSUPPORTED'
    )
      return;
    // A failed render is rendered again on request, but not on every request:
    // a source that cannot be rendered would otherwise queue three attempts
    // each time its tile is viewed.
    if (
      variant.state === 'FAILED' &&
      Date.now() - variant.updatedAt.getTime() < FAILED_RETRY_COOLDOWN_MS
    )
      return;
    await this.addPrepareJob(variant.id, {
      ingredientId,
      organizationId,
      purpose,
      sourceIdentity,
    });
  }

  /**
   * One job per variant: the job id dedupes while a job is still queued or
   * running, so recovery may call this again for a variant whose job vanished.
   */
  async addPrepareJob(
    variantId: string,
    data: MediaDeliveryJobData,
  ): Promise<void> {
    await this.queue.add('prepare', data, {
      attempts: 3,
      backoff: { delay: 30_000, type: 'exponential' },
      jobId: `media-delivery-${variantId}`,
      removeOnComplete: true,
      removeOnFail: true,
    });
  }

  async process(data: MediaDeliveryJobData): Promise<void> {
    if (!this.isEnabled()) return;
    const [source] = await this.issuer.readSources(data.organizationId, [
      data.ingredientId,
    ]);
    // Recheck canonical source and consent after queue delay/retry.
    if (
      !source ||
      mediaSourceIdentity(source) !== data.sourceIdentity ||
      !(await this.issuer.hasPublicPermission(source)) ||
      data.purpose === 'public-social'
    )
      return;
    const where = {
      ingredientId: data.ingredientId,
      isDeleted: false,
      organizationId: data.organizationId,
      policyVersion: MEDIA_DELIVERY_POLICY_VERSION,
      purpose: data.purpose,
      sourceIdentity: data.sourceIdentity,
    };
    const variant = await this.prisma.mediaDeliveryVariant.findFirst({
      where,
      select: { state: true },
    });
    if (
      !variant ||
      variant.state === 'READY' ||
      variant.state === 'UNSUPPORTED'
    )
      return;
    const category = protectedPreviewCategory(source);
    if (!category) return;
    await this.prisma.mediaDeliveryVariant.updateMany({
      data: { state: 'PENDING' },
      where: {
        ...where,
        isDeleted: false,
        organizationId: data.organizationId,
      },
    });
    try {
      // A public copy is the creator's picture as it was made. The platform no
      // longer stamps its own mark on it (a brand's watermark stays an optional
      // export), so the copy is a separate object under a random identity: the
      // private original's key is never what the public reads.
      const isTile = data.purpose === 'public-tile';
      const extension = isTile ? 'mp4' : publicCopyExtension(source, category);
      const storageKey = `public/media/${data.organizationId}/${data.purpose}/${data.sourceIdentity}.${extension}`;
      const sourceKey = requireStoredMediaKey(source);
      if (isTile) await this.files.renderVideoTile(sourceKey, storageKey);
      else await this.files.copyInS3(sourceKey, storageKey);
      await this.prisma.mediaDeliveryVariant.updateMany({
        data: { failureCode: null, state: 'READY', storageKey },
        where: {
          ...where,
          isDeleted: false,
          organizationId: data.organizationId,
        },
      });
    } catch (error: unknown) {
      const filesFailure = describeFilesFailure(error);
      await this.prisma.mediaDeliveryVariant.updateMany({
        data: {
          failureCode: 'PREPARATION_FAILED',
          state: 'FAILED',
          storageKey: null,
        },
        where: {
          ...where,
          isDeleted: false,
          organizationId: data.organizationId,
        },
      });
      // A failed copy leaves the asset without a preview and nothing else
      // records why: BullMQ drops the job (`removeOnFail`). Report it, or a
      // broken renderer shows up only as every tile reading "Preview unavailable".
      Sentry.captureException(error, {
        extra: {
          ...filesFailure,
          ingredientId: data.ingredientId,
          organizationId: data.organizationId,
          purpose: data.purpose,
        },
        tags: { queue: 'media-delivery' },
      });
      throw error;
    }
    if (category === 'videos' && data.purpose === 'public-share')
      await this.enqueueTile(data);
  }

  /**
   * A video that just became public also gets a small copy for the tiles. The
   * full copy is already stored, so a queue that refuses this costs nothing:
   * the tile plays the full copy.
   */
  private async enqueueTile({
    ingredientId,
    organizationId,
  }: MediaDeliveryJobData): Promise<void> {
    try {
      await this.enqueue(organizationId, ingredientId, 'public-tile');
    } catch (error: unknown) {
      Sentry.captureException(error, {
        extra: { ingredientId, organizationId, purpose: 'public-tile' },
        tags: { queue: 'media-delivery' },
      });
    }
  }
}
