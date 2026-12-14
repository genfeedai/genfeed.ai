import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  AnalyticsMetricAvailability,
  type CredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { PrismaService } from '@libs/prisma/prisma.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export function extractProfileCounts(value: unknown): {
  followers?: number;
  subscribers?: number;
} {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const record = value as Record<string, unknown>;
  const followers = asFiniteNumber(
    record.followers ?? record.followerCount ?? record.followersCount,
  );
  const subscribers = asFiniteNumber(
    record.subscribers ?? record.subscriberCount,
  );
  return {
    ...(followers === undefined ? {} : { followers }),
    ...(subscribers === undefined ? {} : { subscribers }),
  };
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function startOfLocalDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

interface UpsertDailySnapshotInput {
  brandId: string;
  credentialId: string;
  followers?: number | null;
  organizationId: string;
  platform: CredentialPlatform;
  subscribers?: number | null;
}

@Traced()
@Injectable()
export class AccountAnalyticsSnapshotService {
  constructor(private readonly prisma: PrismaService) {}

  async upsertDailySnapshot(
    input: UpsertDailySnapshotInput,
    now = new Date(),
  ): Promise<void> {
    const platform = toPrismaCredentialPlatform(input.platform);
    if (!platform) {
      return;
    }

    const date = startOfLocalDay(now);
    const metricAvailability = {
      followers:
        typeof input.followers === 'number'
          ? AnalyticsMetricAvailability.OBSERVED
          : AnalyticsMetricAvailability.UNAVAILABLE,
      subscribers:
        typeof input.subscribers === 'number'
          ? AnalyticsMetricAvailability.OBSERVED
          : AnalyticsMetricAvailability.UNAVAILABLE,
    };

    // A media response often omits account statistics. Preserve any real
    // observation already written by another collector for this channel.
    if (input.followers == null && input.subscribers == null) {
      await this.prisma.accountAnalyticsSnapshot.createMany({
        data: [
          {
            brandId: input.brandId,
            credentialId: input.credentialId,
            organizationId: input.organizationId,
            platform,
            date,
            metricAvailability,
          },
        ],
        skipDuplicates: true,
      });
      return;
    }
    const updateExisting = async (): Promise<boolean> => {
      const { count } = await this.prisma.accountAnalyticsSnapshot.updateMany({
        data: {
          ...(input.followers === undefined
            ? {}
            : { followers: input.followers }),
          metricAvailability,
          ...(input.subscribers === undefined
            ? {}
            : { subscribers: input.subscribers }),
        },
        where: scopedWhere(input.organizationId, {
          credentialId: input.credentialId,
          date,
        }),
      });
      return count > 0;
    };

    if (await updateExisting()) {
      return;
    }

    try {
      await this.prisma.accountAnalyticsSnapshot.create({
        data: {
          brandId: input.brandId,
          credentialId: input.credentialId,
          date,
          followers: input.followers ?? null,
          metricAvailability,
          organizationId: input.organizationId,
          platform,
          subscribers: input.subscribers ?? null,
        },
      });
    } catch (error: unknown) {
      // A second collector wrote this credential and day between the update and
      // the create. Fold into its row; a row outside this organization stays
      // untouched, so the original error still surfaces.
      if (!isUniqueConstraintError(error) || !(await updateExisting())) {
        throw error;
      }
    }
  }

  async findLatest(
    organizationId: string,
    credentialId: string,
  ): Promise<{
    date: Date;
    followers: number | null;
    subscribers: number | null;
  } | null> {
    return this.prisma.accountAnalyticsSnapshot.findFirst({
      select: { date: true, followers: true, subscribers: true },
      where: scopedWhere(organizationId, { credentialId }),
      orderBy: { date: 'desc' },
    });
  }
}
