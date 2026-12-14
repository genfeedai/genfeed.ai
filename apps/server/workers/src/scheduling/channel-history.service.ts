import {
  AccountAnalyticsSnapshotService,
  extractProfileCounts,
} from '@api/endpoints/analytics/account-analytics-snapshot.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { fromPrismaCredentialPlatform } from '@genfeedai/contracts';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';

const PAGE_SIZE = 100;

// Only provider observations from this day can fill gaps between posts.
export function dailyProfileCounts(
  signals: unknown,
  credentialId: string,
  platform: string,
  now: Date,
) {
  const snapshot = readRecord(readRecord(signals)[`${platform}Authorized`]);
  if (
    snapshot.credentialId !== credentialId ||
    snapshot.platform !== platform ||
    !Array.isArray(snapshot.evidence)
  )
    return {};
  for (const raw of snapshot.evidence) {
    const evidence = readRecord(raw);
    if (
      evidence.status !== 'available' ||
      typeof evidence.observedAt !== 'string'
    )
      continue;
    const observed = new Date(evidence.observedAt);
    if (observed > now || observed.toDateString() !== now.toDateString())
      continue;
    const value = readRecord(evidence.value);
    if (value.hiddenSubscriberCount === true) continue;
    const counts = extractProfileCounts(value);
    if (counts.followers !== undefined || counts.subscribers !== undefined)
      return counts;
  }
  return {};
}

@Injectable()
export class ChannelHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly snapshots: AccountAnalyticsSnapshotService,
    private readonly logger: LoggerService,
  ) {}
  async capture(now = new Date()) {
    let cursor: string | undefined;
    let completed = 0,
      failed = 0;
    for (;;) {
      const organizations = await this.prisma.organization.findMany({
        where: { isDeleted: false, ...(cursor ? { id: { gt: cursor } } : {}) },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: PAGE_SIZE,
      });
      if (!organizations.length) break;
      const channels = await this.prisma.credential.findMany({
        where: {
          isConnected: true,
          isDeleted: false,
          organizationId: { in: organizations.map((org) => org.id) },
          brand: { is: { isDeleted: false, isActive: true } },
          platform: {
            in: [
              'TWITTER',
              'INSTAGRAM',
              'YOUTUBE',
              'TIKTOK',
              'FACEBOOK',
              'THREADS',
              'PINTEREST',
              'MASTODON',
              'LINKEDIN',
              'REDDIT',
            ],
          },
        },
        select: {
          id: true,
          organizationId: true,
          brandId: true,
          platform: true,
          warmupSignals: true,
        },
        orderBy: { id: 'asc' },
      });
      for (const channel of channels) {
        const { id, organizationId, brandId } = channel;
        const platform = fromPrismaCredentialPlatform(channel.platform);
        if (!organizationId || !brandId || !platform) continue;
        try {
          await this.snapshots.upsertDailySnapshot(
            {
              organizationId,
              brandId,
              credentialId: id,
              platform,
              ...dailyProfileCounts(channel.warmupSignals, id, platform, now),
            },
            now,
          );
          completed++;
        } catch {
          failed++;
          this.logger.warn('Daily channel snapshot failed', {
            credentialId: id,
          });
        }
      }
      if (organizations.length < PAGE_SIZE) break;
      cursor = organizations.at(-1)?.id;
    }
    return { completed, failed };
  }
}
