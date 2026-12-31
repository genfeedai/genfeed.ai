import { CredentialPlatform, type Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Days until the data of a channel its member disconnected is deleted. YouTube
 * allows 7, so the retention sweep has a day of retries before the limit.
 */
const YOUTUBE_DISCONNECT_DELETION_DAYS = 6;

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

export function disconnectDeletionDate(now: Date): Date {
  return addDays(now, YOUTUBE_DISCONNECT_DELETION_DAYS);
}

/**
 * Dates the deletion of YouTube channels whose brand, organization or account
 * is being deleted, in the caller's transaction: both happen or neither does.
 * A dated channel that still holds a token is revoked by the next retention
 * sweep. An earlier date is kept.
 */
export const scheduleYoutubeDataDeletion = traced(
  'scheduleYoutubeDataDeletion',
  async (
    tx: Prisma.TransactionClient,
    where: Prisma.CredentialWhereInput,
    now = new Date(),
  ): Promise<void> => {
    // sql-risk-audit: ignore bulk-write-tenant-review -- The caller's filter names the organization, brand or person being deleted; must include disconnected rows.
    // tenant-scope-ignore: the caller's filter names what is being deleted and must include disconnected rows
    await tx.credential.updateMany({
      data: { dataDeletionDueAt: disconnectDeletionDate(now) },
      where: {
        AND: [where],
        dataDeletionDueAt: null,
        platform: CredentialPlatform.YOUTUBE,
      },
    });
  },
);

/**
 * A new authorization keeps the data of the connection it replaces: the same
 * person, the same brand and the same channel. A colleague or another brand
 * connecting that channel is a separate consent and saves nothing of theirs.
 */
export const keepReauthorizedYoutubeData = traced(
  'keepReauthorizedYoutubeData',
  async (
    tx: Prisma.TransactionClient,
    connected: {
      brandId: string | null;
      externalId: string;
      id: string;
      organizationId: string;
      userId: string | null;
    },
  ): Promise<void> => {
    const { brandId, externalId, id, organizationId, userId } = connected;
    // sql-risk-audit: ignore bulk-write-tenant-review -- Bound to one organization, brand and channel; must include disconnected rows.
    // tenant-scope-ignore: bound to one organization and must include disconnected rows
    await tx.credential.updateMany({
      data: { dataDeletionDueAt: null },
      where: {
        dataDeletionDueAt: { not: null },
        organizationId,
        platform: CredentialPlatform.YOUTUBE,
        OR: [
          { id },
          ...(brandId && userId ? [{ brandId, externalId, userId }] : []),
        ],
      },
    });
  },
);
