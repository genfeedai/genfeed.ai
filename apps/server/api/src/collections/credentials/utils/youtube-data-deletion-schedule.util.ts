import { CredentialPlatform, type Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Days until the data of a channel its member disconnected is deleted. YouTube
 * allows 7, so the retention sweep has a day of retries before the limit.
 */
const YOUTUBE_DISCONNECT_DELETION_DAYS = 6;

/**
 * Days that data read from YouTube is kept without reading it again. YouTube
 * allows 30 (Developer Policies III.E.4.d), so two are left to repair a failing
 * sweep.
 */
export const YOUTUBE_READ_DATA_DAYS = 28;

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function disconnectDeletionDate(now: Date): Date {
  return addDays(now, YOUTUBE_DISCONNECT_DELETION_DAYS);
}

/**
 * Dates the deletion of YouTube channels whose brand or organization is being
 * deleted, in the caller's transaction: both happen or neither does.
 * A dated channel that still holds a token is revoked by the next retention
 * sweep. An earlier date is kept, a later one is brought forward.
 */
export const scheduleYoutubeDataDeletion = traced(
  'scheduleYoutubeDataDeletion',
  async (
    tx: Prisma.TransactionClient,
    where: Prisma.CredentialWhereInput,
    now = new Date(),
  ): Promise<void> => {
    const dueAt = disconnectDeletionDate(now);
    // sql-risk-audit: ignore bulk-write-tenant-review -- The caller's filter names the organization or brand being deleted; must include disconnected rows.
    // tenant-scope-ignore: the caller's filter names what is being deleted and must include disconnected rows
    await tx.credential.updateMany({
      data: { dataDeletionDueAt: dueAt },
      where: {
        AND: [where],
        OR: [{ dataDeletionDueAt: null }, { dataDeletionDueAt: { gt: dueAt } }],
        platform: CredentialPlatform.YOUTUBE,
      },
    });
  },
);

/** Dates a channel and its earlier connections in the brand; keeps earlier dates. */
export const dateYoutubeDeletion = traced(
  'dateYoutubeDeletion',
  async (
    tx: Prisma.TransactionClient,
    channel: {
      brandId: string | null;
      externalId: string | null;
      id: string;
      organizationId: string | null;
    },
    dueAt = disconnectDeletionDate(new Date()),
  ): Promise<void> => {
    const { brandId, externalId, id, organizationId } = channel;
    // sql-risk-audit: ignore bulk-write-tenant-review -- Bound to one organization, brand and channel; must include disconnected rows.
    // tenant-scope-ignore: bound to organizationId and must include disconnected rows
    await tx.credential.updateMany({
      data: { dataDeletionDueAt: dueAt },
      where: {
        organizationId,
        platform: CredentialPlatform.YOUTUBE,
        AND: [
          {
            OR: [
              { id },
              ...(brandId && externalId
                ? [{ brandId, externalId, isDeleted: true }]
                : []),
            ],
          },
          {
            OR: [
              { dataDeletionDueAt: null },
              { dataDeletionDueAt: { gt: dueAt } },
            ],
          },
        ],
      },
    });
  },
);

/**
 * A new authorization keeps the data of the connection it replaces: the same
 * person, the same brand and the same channel. A colleague or another brand
 * connecting that channel is a separate consent and saves nothing of theirs.
 * The replaced connection loses its token: the new one holds the grant now, and
 * without a date no sweep would revoke or clear it.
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
    if (brandId && userId) {
      // sql-risk-audit: ignore bulk-write-tenant-review -- Bound to one organization, brand and channel; must include disconnected rows.
      // tenant-scope-ignore: bound to one organization and must include disconnected rows
      await tx.credential.updateMany({
        data: {
          accessToken: null,
          accessTokenExpiry: null,
          refreshToken: null,
          refreshTokenExpiry: null,
        },
        where: {
          brandId,
          dataDeletionDueAt: { not: null },
          externalId,
          id: { not: id },
          organizationId,
          platform: CredentialPlatform.YOUTUBE,
          userId,
        },
      });
    }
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
