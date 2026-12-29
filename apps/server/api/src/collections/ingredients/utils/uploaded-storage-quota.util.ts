import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IngredientOrigin } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';
import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * What one organization may keep from its own uploads. Generated media is not
 * counted: it is paid for with credits, and capping it here would stop a heavy
 * paying user from uploading a reference. A fixed ceiling against abuse, the
 * same for every plan, not a plan allowance.
 */
export const UPLOADED_STORAGE_QUOTA_BYTES = 50 * 1024 * 1024 * 1024;

const STORAGE_QUOTA_EXCEEDED_CODE = 'storage_quota_exceeded';

/** The organization is at its upload ceiling, so no further upload starts. */
export class UploadedStorageQuotaExceededException extends HttpException {
  constructor() {
    super(
      {
        code: STORAGE_QUOTA_EXCEEDED_CODE,
        detail:
          'This organization has reached its upload storage limit. Delete files you no longer need, then upload again.',
        title: 'Upload storage is full',
      },
      HttpStatus.PAYLOAD_TOO_LARGE,
    );
  }
}

/**
 * Bytes of live uploads. A row's own `fileSize` wins; uploads that never wrote
 * it (the multipart routes) fall back to the size on their metadata record.
 */
export const readUploadedStorageBytes = traced(
  'readUploadedStorageBytes',
  async (
    prisma: Pick<PrismaService, '$queryRaw'>,
    organizationId: string,
  ): Promise<number> => {
    // sql-risk-audit: ignore raw-sql-review -- Tagged template (every value is a bound parameter), one organization, aggregate only; the join reads the row's own metadata.
    const rows = await runHandledRawSql('organization-wide', () =>
      prisma.$queryRaw<{ bytes: number | null }[]>(Prisma.sql`
    SELECT COALESCE(SUM(COALESCE(i."fileSize", m."size", 0)), 0)::float8 AS "bytes"
    FROM "ingredients" i
    LEFT JOIN "metadata" m ON m."id" = i."metadataId"
    WHERE i."organizationId" = ${organizationId}
      AND i."origin" = ${IngredientOrigin.UPLOADED}::"IngredientOrigin"
      AND i."isDeleted" = false`),
    );

    return Number(rows[0]?.bytes ?? 0);
  },
);

/**
 * Refuses a new upload once the organization's live uploads reach the ceiling.
 * The file's own size is not known here for every route, so one last upload
 * can land past the ceiling; the per-file caps bound by how much.
 */
export const assertUploadedStorageWithinQuota = traced(
  'assertUploadedStorageWithinQuota',
  async (
    prisma: Pick<PrismaService, '$queryRaw'>,
    organizationId: string,
  ): Promise<void> => {
    const used = await readUploadedStorageBytes(prisma, organizationId);

    if (used >= UPLOADED_STORAGE_QUOTA_BYTES) {
      throw new UploadedStorageQuotaExceededException();
    }
  },
);
