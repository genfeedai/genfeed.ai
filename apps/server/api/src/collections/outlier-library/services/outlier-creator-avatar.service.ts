import { createHash } from 'node:crypto';
import { isMirrorableAvatarUrl } from '@api/collections/credentials/utils/provider-placeholder-image.util';
import { assertUrlNotPrivate } from '@api/helpers/utils/ssrf/ssrf.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { FileInputType } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Copies of public profile photos; every response signs links under it. */
const AVATAR_UPLOAD_TYPE = 'social-avatars';
const SOURCE_HASH_LENGTH = 16;

/**
 * One name per creator and picture. Stored files are cached for good, so a new
 * picture needs a new name; the query is left out because platforms re-sign
 * the same picture on every read.
 */
function avatarFileName(creatorId: string, sourceUrl: string): string {
  const hash = createHash('sha256')
    .update(new URL(sourceUrl).pathname)
    .digest('hex')
    .slice(0, SOURCE_HASH_LENGTH);
  return `outlier-${creatorId}-${hash}`;
}

/**
 * Genfeed's copy of a tracked creator's profile picture. The row's
 * `avatarStorageKey` names the file, so a removal request can delete it.
 */
@Traced()
@Injectable()
export class OutlierCreatorAvatarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesClientService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Copies the picture a read returned, once per picture. A failure never
   * fails the read: a creator with no copy yet shows the platform's link, and
   * the next weekly read tries again.
   */
  async store(creatorId: string, sourceUrl: string): Promise<void> {
    if (!isMirrorableAvatarUrl(sourceUrl)) {
      return;
    }
    try {
      const previousKey = await this.readKey(creatorId);
      const name = avatarFileName(creatorId, sourceUrl);
      if (previousKey?.endsWith(`/${name}`)) {
        return;
      }
      const copy = await this.upload(name, sourceUrl);
      if (!copy) {
        await this.linkPlatformPicture(creatorId, sourceUrl);
        return;
      }
      if (!(await this.saveCopy(creatorId, previousKey, copy))) {
        return;
      }
      if (previousKey) {
        await this.files.deleteStoredObject(previousKey);
      }
    } catch (error: unknown) {
      this.logger.warn('Failed to store outlier creator avatar', {
        creatorId,
        error: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  /**
   * Deletes the stored pictures of these creators. Throws when a file could
   * not be deleted, with its key still on the row, so asking again finishes.
   */
  async deleteFiles(creatorIds: readonly string[]): Promise<void> {
    const rows = await this.prisma.outlierCreator.findMany({
      select: { avatarStorageKey: true },
      take: creatorIds.length,
      where: {
        avatarStorageKey: { not: null },
        id: { in: [...creatorIds] },
      },
    });
    for (const { avatarStorageKey } of rows) {
      if (avatarStorageKey) {
        await this.files.deleteStoredObject(avatarStorageKey);
      }
    }
  }

  private async readKey(creatorId: string): Promise<string | null> {
    const row = await this.prisma.outlierCreator.findFirst({
      select: { avatarStorageKey: true },
      where: { id: creatorId },
    });
    return row?.avatarStorageKey ?? null;
  }

  private async upload(
    name: string,
    sourceUrl: string,
  ): Promise<{ key: string; url: string } | null> {
    try {
      assertUrlNotPrivate(sourceUrl);
      const metadata = await this.files.uploadToS3(name, AVATAR_UPLOAD_TYPE, {
        type: FileInputType.URL,
        url: sourceUrl,
      });
      return metadata.publicUrl
        ? {
            key: metadata.s3Key ?? `ingredients/${AVATAR_UPLOAD_TYPE}/${name}`,
            url: metadata.publicUrl,
          }
        : null;
    } catch (error: unknown) {
      this.logger.warn('Failed to copy outlier creator avatar', {
        error: error instanceof Error ? error.message : 'unknown',
        name,
      });
      return null;
    }
  }

  /**
   * Puts the copy on the row. When the creator was removed, or another read
   * saved a picture, while this one was copied, the file nobody points at is
   * deleted instead.
   */
  private async saveCopy(
    creatorId: string,
    previousKey: string | null,
    copy: { key: string; url: string },
  ): Promise<boolean> {
    let isSaved = false;
    try {
      // sql-risk-audit: ignore bulk-write-tenant-review -- Outlier creators are platform-wide rows with no tenant column; the write is keyed on one creator id.
      const saved = await this.prisma.outlierCreator.updateMany({
        data: { avatarStorageKey: copy.key, avatarUrl: copy.url },
        where: {
          avatarStorageKey: previousKey,
          id: creatorId,
          isDeleted: false,
          status: { not: 'removed' },
        },
      });
      isSaved = saved.count > 0;
    } finally {
      if (!isSaved && (await this.readKey(creatorId)) !== copy.key) {
        await this.files.deleteStoredObject(copy.key);
      }
    }
    return isSaved;
  }

  private async linkPlatformPicture(
    creatorId: string,
    avatarUrl: string,
  ): Promise<void> {
    // sql-risk-audit: ignore bulk-write-tenant-review -- Outlier creators are platform-wide rows with no tenant column; the write is keyed on one creator id.
    await this.prisma.outlierCreator.updateMany({
      data: { avatarUrl },
      where: {
        avatarStorageKey: null,
        id: creatorId,
        isDeleted: false,
        status: { not: 'removed' },
      },
    });
  }
}
