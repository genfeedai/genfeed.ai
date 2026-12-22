import { randomUUID } from 'node:crypto';
import { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MEMBERSHIP_PREFIX = 'member-access';
// Short TTL bounds staleness for membership changes that don't flow through
// the explicit invalidation choke point.
const MEMBERSHIP_TTL_SECONDS = 60;
// Longer than any entry's TTL, so nothing outlives the epoch that replaced it.
const EPOCH_TTL_SECONDS = 24 * 60 * 60;

function buildEpochKey(userId: string): string {
  return `${MEMBERSHIP_PREFIX}-epoch:${userId}`;
}

/**
 * Redis cache for "is this user an active member of this organization", read on
 * every API-key request.
 *
 * Only a positive answer is cached. Entries are keyed by the user's
 * invalidation epoch, read before the membership is loaded, so a load that
 * started before an invalidation writes where nobody reads again. An epoch is
 * never reused: a counter would restart once it expired and could name a live
 * entry again. When Redis cannot answer, the membership is loaded every time.
 */
@Traced()
@Injectable()
export class MembershipAccessCacheService {
  private readonly context = { service: MembershipAccessCacheService.name };

  constructor(
    private readonly redisService: RedisService,
    private readonly logger: LoggerService,
  ) {}

  async isActiveMember(
    userId: string,
    organizationId: string,
    load: () => Promise<boolean>,
  ): Promise<boolean> {
    const publisher = this.redisService.getPublisher();
    if (!publisher) {
      return load();
    }

    let key: string | null = null;
    try {
      const epoch = (await publisher.get(buildEpochKey(userId))) ?? '0';
      key = `${MEMBERSHIP_PREFIX}:${userId}:${epoch}:${organizationId}`;
      if ((await publisher.get(key)) !== null) {
        return true;
      }
    } catch (error: unknown) {
      this.logger.error(
        `Failed to read membership cache for user ${userId}`,
        error,
        this.context,
      );
    }

    const isMember = await load();
    if (isMember && key) {
      try {
        await publisher.setex(key, MEMBERSHIP_TTL_SECONDS, '1');
      } catch (error: unknown) {
        this.logger.error(
          `Failed to write membership cache for user ${userId}`,
          error,
          this.context,
        );
      }
    }
    return isMember;
  }

  async invalidateForUser(userId: string): Promise<void> {
    const publisher = this.redisService.getPublisher();
    if (!publisher) {
      return;
    }

    try {
      await publisher.setex(
        buildEpochKey(userId),
        EPOCH_TTL_SECONDS,
        randomUUID(),
      );
    } catch (error: unknown) {
      this.logger.error(
        `Failed to invalidate membership cache for user ${userId}`,
        error,
        this.context,
      );
    }
  }
}
