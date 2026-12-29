import {
  buildRcKeysSetKey,
  buildRcOrganizationKeysSetKey,
} from '@api/common/constants/request-context-cache.constants';
import { invalidateRedisSnapshot } from '@api/common/services/redis-cache-snapshot.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class RequestContextCacheService {
  private readonly context = { service: RequestContextCacheService.name };

  constructor(
    private readonly redisService: RedisService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Invalidate all cached contexts for a canonical Genfeed user ID.
   * Reads the set of cached keys, unlinks them, then removes the set.
   */
  async invalidateForUser(userId: string): Promise<void> {
    const publisher = this.redisService.getPublisher();
    if (!publisher) {
      return;
    }

    try {
      const keysSetKey = buildRcKeysSetKey(userId);
      const invalidatedCount = await invalidateRedisSnapshot(
        publisher,
        keysSetKey,
      );

      this.logger.debug(
        `Invalidated ${invalidatedCount} context key(s) for user ${userId}`,
        this.context,
      );
    } catch (error: unknown) {
      this.logger.error(
        `Failed to invalidate context for user ${userId}`,
        error,
        this.context,
      );
    }
  }

  /**
   * Invalidate all cached contexts for a given organization ID.
   * Reads the organization's set of cached keys, unlinks them, then removes
   * the set.
   */
  async invalidateForOrganization(organizationId: string): Promise<void> {
    const publisher = this.redisService.getPublisher();
    if (!publisher) {
      return;
    }

    try {
      const invalidatedCount = await invalidateRedisSnapshot(
        publisher,
        buildRcOrganizationKeysSetKey(organizationId),
      );

      this.logger.debug(
        `Invalidated ${invalidatedCount} context key(s) for organization ${organizationId}`,
        this.context,
      );
    } catch (error: unknown) {
      this.logger.error(
        `Failed to invalidate context for organization ${organizationId}`,
        error,
        this.context,
      );
    }
  }
}
