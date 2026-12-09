import { randomUUID } from 'node:crypto';
import {
  detectEventUploadImageType,
  EVENT_UPLOAD_MAX_BYTES,
} from '@api/events/event-upload-image.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { FileInputType } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const UPLOAD_MAX_AGE_MS = 24 * 60 * 60_000;

export interface EventUploadFile {
  buffer?: Buffer;
  size: number;
}

/** The buyer's photo, stored before payment and used at checkout. */
@Traced()
@Injectable()
export class EventUploadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly filesClient: FilesClientService,
  ) {}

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
