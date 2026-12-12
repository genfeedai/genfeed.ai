import { randomUUID } from 'node:crypto';
import {
  detectEventUploadImageType,
  EVENT_UPLOAD_MAX_BYTES,
} from '@api/events/event-upload-image.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { FileInputType } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const UPLOAD_MAX_AGE_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** Photos nobody paid for are removed after two days, unpaid orders after a week. */
const STALE_UPLOAD_MS = 2 * DAY_MS;
const STALE_UNPAID_ORDER_MS = 7 * DAY_MS;
const SWEEP_BATCH = 50;

export interface EventUploadFile {
  buffer?: Buffer;
  size: number;
}

/** The buyer's photo, stored before payment and used at checkout. */
@Traced()
@Injectable()
export class EventUploadsService {
  private lastSweepAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly filesClient: FilesClientService,
    private readonly loggerService: LoggerService,
  ) {}

  /**
   * Cleans up what abandoned checkouts leave behind, at most once an hour per
   * process and without waiting: stored photos of unpaid uploads and unpaid
   * orders (which hold the buyer's email). A paid order keeps its own photo.
   */
  sweepStaleInBackground(): void {
    const now = Date.now();
    if (now - this.lastSweepAt < HOUR_MS) {
      return;
    }
    this.lastSweepAt = now;
    void this.sweepStale(now).catch((error: unknown) => {
      this.loggerService.error('Event cleanup failed', error);
    });
  }

  async sweepStale(now: number = Date.now()): Promise<void> {
    // tenant-scope-ignore: an event upload belongs to no organization; stale rows are found by age.
    const stale = await this.prisma.eventUpload.findMany({
      select: { id: true, storageKey: true },
      take: SWEEP_BATCH,
      where: { createdAt: { lt: new Date(now - STALE_UPLOAD_MS) } },
    });
    for (const upload of stale) {
      // tenant-scope-ignore: event orders belong to no organization; the order is found by its stored photo.
      const inUse = await this.prisma.eventOrder.findFirst({
        select: { id: true },
        where: {
          OR: [
            { sourceKey: upload.storageKey },
            { film: { sourceKeys: { has: upload.storageKey } } },
          ],
        },
      });
      if (!inUse) {
        await this.filesClient.deleteStoredObject(upload.storageKey);
      }
      // tenant-scope-ignore: an event upload belongs to no organization; it is addressed by its own id.
      await this.prisma.eventUpload.delete({ where: { id: upload.id } });
    }

    // tenant-scope-ignore: event orders belong to no organization; unpaid ones are found by status and age.
    // sql-risk-audit: ignore bulk-write-tenant-review -- Soft-deletes only unpaid event orders older than a week; event orders have no organization.
    await this.prisma.eventOrder.updateMany({
      data: { isDeleted: true },
      where: {
        createdAt: { lt: new Date(now - STALE_UNPAID_ORDER_MS) },
        isDeleted: false,
        status: 'pending',
        film: null,
      },
    });
  }

  async create(
    file: EventUploadFile | undefined,
  ): Promise<{ uploadId: string }> {
    if (!file?.buffer || file.size === 0) {
      throw new BadRequestException('Add a photo to continue.');
    }
    if (file.size > EVENT_UPLOAD_MAX_BYTES) {
      throw new BadRequestException(
        'That photo is too large. Use up to 10 MB.',
      );
    }
    const type = detectEventUploadImageType(file.buffer);
    if (!type) {
      throw new BadRequestException('Use a JPEG, PNG or WebP photo.');
    }

    const fileName = `event-upload-${randomUUID()}.${type.extension}`;
    const stored = await this.filesClient.uploadToS3(fileName, 'images', {
      contentType: type.contentType,
      data: file.buffer,
      type: FileInputType.BUFFER,
    });

    // tenant-scope-ignore: an event upload belongs to no organization; it is addressed by its own id.
    const upload = await this.prisma.eventUpload.create({
      data: {
        contentType: type.contentType,
        sizeBytes: file.size,
        storageKey: stored.s3Key ?? `ingredients/images/${fileName}`,
      },
    });
    return { uploadId: upload.id };
  }

  /** The stored photo of an upload still fresh enough to buy with, or null. */
  async findUsable(uploadId: string): Promise<{ storageKey: string } | null> {
    // tenant-scope-ignore: an event upload belongs to no organization; it is addressed by its own id.
    return this.prisma.eventUpload.findFirst({
      select: { storageKey: true },
      where: {
        createdAt: { gt: new Date(Date.now() - UPLOAD_MAX_AGE_MS) },
        id: uploadId,
      },
    });
  }
}
