import * as crypto from 'node:crypto';
import { isTrustedMcpOriginProof } from '@api/action-origin/mcp-origin-proof.util';
import { CreateApiKeyDto } from '@api/collections/api-keys/dto/create-api-key.dto';
import { UpdateApiKeyDto } from '@api/collections/api-keys/dto/update-api-key.dto';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { assertBrandKitWriteGrant } from '@api/collections/api-keys/utils/brand-kit-write-grant.util';
import {
  CACHE_PATTERNS,
  CACHE_TAGS,
} from '@api/common/constants/cache-patterns.constants';
import { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  BaseService,
  type PopulateInput,
} from '@api/shared/services/base/base.service';
import { isCloudDeployment } from '@genfeedai/config';
import {
  ActionOrigin,
  API_KEY_ACTION_ORIGIN_METADATA_KEY,
  API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY,
  ApiKeyScope,
} from '@genfeedai/contracts';
import {
  API_KEY_ALLOWED_BRANDS_METADATA_KEY,
  CONNECT_GENFEED_VERIFICATION_METADATA_KEY,
  MCP_ACTIVE_ORGANIZATION_METADATA_KEY,
  MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY,
  MCP_OAUTH_SESSION_KIND,
  readApiKeyAllowedBrandIds,
} from '@genfeedai/contracts/constants';
import { resolveMcpAccessModeForResource } from '@genfeedai/helpers/integrations/mcp-resource.helper';
import {
  type McpAccessMode,
  mostRestrictiveMcpAccessMode,
} from '@genfeedai/mcp-kit';
import { getApiRateLimitForTier } from '@genfeedai/pricing';
import type { Prisma } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';

/**
 * Every scope the platform recognizes. Any other scope, including the wildcard
 * "*", is rejected at key creation and rotation. The public create endpoint is
 * further restricted to the self-service presets (see CreateApiKeyDto); this
 * set is the floor that also covers managed keys minted internally.
 */
const KNOWN_API_KEY_SCOPES: ReadonlySet<string> = new Set(
  Object.values(ApiKeyScope),
);

const DEFAULT_API_KEY_SCOPES: readonly string[] = [
  'videos:create',
  'videos:read',
  'images:create',
  'images:read',
  'analytics:read',
];

/**
 * Result of a rate-limit check. `limit` is `null` when the caller has no
 * platform-enforced ceiling (Enterprise custom / non-cloud unlimited).
 * `retryAfterSeconds` is only meaningful when `allowed` is `false`.
 */
export interface ApiKeyRateLimitResult {
  allowed: boolean;
  limit: number | null;
  retryAfterSeconds: number;
}

@Traced()
@Injectable()
export class ApiKeysService extends BaseService<
  ApiKeyDocument,
  CreateApiKeyDto,
  UpdateApiKeyDto,
  Prisma.ApiKeyWhereInput
> {
  private static readonly RATE_LIMIT_WINDOW_MS = 60_000; // 1 minute sliding window
  private static readonly VERIFY_CACHE_TTL_SECONDS = 90;
  private static readonly VERIFY_CACHE_PREFIX = 'apikey:verify:';
  private static readonly VERIFY_CACHE_ID_PREFIX = 'apikey:verify:id:';
  private static readonly LAST_USED_THROTTLE_SECONDS = 60;
  private static readonly LAST_USED_GATE_PREFIX = 'apikey:last-used:gate:';
  private static readonly LAST_USED_PENDING_PREFIX =
    'apikey:last-used:pending:';
  private static readonly LOCAL_THROTTLE_MAX_ENTRIES = 10_000;

  private readonly localLastUsedThrottle = new Map<
    string,
    { lastFlushedAtMs: number; pendingCount: number }
  >();

  /**
   * Atomic sliding-window rate-limit check, ported from the MCP transport's
   * proven `RateLimitService.CONSUME_LUA` (apps/server/mcp/src/services/rate-limit.service.ts).
   * Prune expired entries → count → conditionally add the new member if under
   * the limit → refresh TTL, all in one round trip so concurrent requests for
   * the same key can never all observe the same under-limit count and burst
   * past it. Returns `[allowed(1|0), count, referenceScoreMs]` where
   * `referenceScoreMs` is the current time (allowed) or the oldest in-window
   * entry's score (blocked, used to compute Retry-After).
   */
  private static readonly RATE_LIMIT_LUA = `
    redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[2])
    local count = redis.call('ZCARD', KEYS[1])
    if count >= tonumber(ARGV[3]) then
      local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
      local ref = oldest[2] or ARGV[1]
      return {0, count, ref}
    end
    redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[5]))
    return {1, count + 1, ARGV[1]}
  `;

  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    private readonly configService: ConfigService,
    private readonly redisService: RedisService,
    private readonly cacheInvalidationService: CacheInvalidationService,
  ) {
    super(prisma, 'apiKey', logger);
  }

  /**
   * Validate that an API key's default brand (#5219) belongs to the key's own
   * organization and is not soft-deleted. Called at create and update; MCP
   * generation tools re-validate at use time in case the brand was deleted or
   * relocated after the key was configured.
   */
  async assertValidDefaultBrandId(
    organizationId: string,
    defaultBrandId: string | null | undefined,
    allowedBrandIds?: readonly string[],
  ): Promise<void> {
    if (!defaultBrandId) {
      return;
    }
    const resolved = await this.resolveValidDefaultBrandId(
      organizationId,
      defaultBrandId,
    );
    if (!resolved) {
      throw new BadRequestException(
        "defaultBrandId must reference a brand in this API key's organization.",
      );
    }
    if (allowedBrandIds && !allowedBrandIds.includes(defaultBrandId)) {
      throw new BadRequestException(
        'defaultBrandId must be one of the allowedBrandIds.',
      );
    }
  }

  /**
   * A brand allowlist (#9130) may name only live brands of the key's own
   * organization, and a default brand on the same key must be one of them.
   */
  async assertValidAllowedBrandIds(
    organizationId: string,
    allowedBrandIds: readonly string[] | undefined,
    defaultBrandId: string | null | undefined,
  ): Promise<void> {
    if (allowedBrandIds === undefined) {
      return;
    }
    const live = await this.resolveLiveAllowedBrandIds(
      organizationId,
      allowedBrandIds,
    );
    if (
      allowedBrandIds.length === 0 ||
      live.length !== new Set(allowedBrandIds).size
    ) {
      throw new BadRequestException(
        "allowedBrandIds must reference brands in this API key's organization.",
      );
    }
    if (defaultBrandId && !allowedBrandIds.includes(defaultBrandId)) {
      throw new BadRequestException(
        'defaultBrandId must be one of the allowedBrandIds.',
      );
    }
  }

  /**
   * The live brands a restricted key may still reach in `organizationId`, in
   * allowlist order. Brands deleted since the key was made drop out; a key
   * acting in another organization reaches none of them.
   */
  async resolveLiveAllowedBrandIds(
    organizationId: string,
    allowedBrandIds: readonly string[],
  ): Promise<string[]> {
    if (allowedBrandIds.length === 0) {
      return [];
    }
    const brands = await this.prisma.brand.findMany({
      select: { id: true },
      where: {
        id: { in: [...allowedBrandIds] },
        isDeleted: false,
        organizationId,
      },
    });
    const live = new Set(brands.map((brand) => brand.id));
    return allowedBrandIds.filter((brandId) => live.has(brandId));
  }

  /**
   * The brands a rotated key keeps (#9130): the old key's allowed brands that
   * still exist, and its default brand when that still exists and stays in
   * the list. A key whose every allowed brand was deleted cannot be rotated.
   */
  async resolveRotationBrandReach(
    organizationId: string,
    existingKey: { defaultBrandId?: string | null; metadata?: unknown },
  ): Promise<{ allowedBrandIds?: string[]; defaultBrandId?: string }> {
    const existingAllowedBrandIds = readApiKeyAllowedBrandIds(
      existingKey.metadata,
    );
    const allowedBrandIds = existingAllowedBrandIds
      ? await this.resolveLiveAllowedBrandIds(
          organizationId,
          existingAllowedBrandIds,
        )
      : undefined;
    if (allowedBrandIds?.length === 0) {
      throw new BadRequestException(
        'Every brand this API key was limited to has been deleted. Create a new key instead.',
      );
    }
    const defaultBrandId = await this.resolveValidDefaultBrandId(
      organizationId,
      existingKey.defaultBrandId,
    );
    const isDefaultAllowed =
      defaultBrandId !== undefined &&
      (!allowedBrandIds || allowedBrandIds.includes(defaultBrandId));
    return {
      allowedBrandIds,
      defaultBrandId: isDefaultAllowed ? defaultBrandId : undefined,
    };
  }

  /**
   * Re-validate an API key's configured defaultBrandId at use time (#5219):
   * still belongs to the key's organization and is not soft-deleted. Returns
   * the id when valid, `undefined` otherwise (a deleted/relocated brand must
   * not silently resolve as if it were still the key's default).
   */
  async resolveValidDefaultBrandId(
    organizationId: string,
    defaultBrandId: string | null | undefined,
  ): Promise<string | undefined> {
    if (!defaultBrandId) {
      return undefined;
    }
    const brand = await this.prisma.brand.findFirst({
      select: { id: true },
      where: { id: defaultBrandId, isDeleted: false, organizationId },
    });
    return brand?.id;
  }

  /**
   * General request-scoping fallback for API-key auth when the key has no
   * (valid) default brand — every organization has at least one non-deleted
   * brand (#5219). This is a convenience for non-generation reads, not a
   * substitute for the stricter generation-brand resolution.
   */
  async resolveAnyBrandId(organizationId: string): Promise<string | undefined> {
    const brand = await this.prisma.brand.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
      where: { isDeleted: false, organizationId },
    });
    return brand?.id;
  }

  /**
   * Generate a secure API key
   */
  generateApiKey(): string {
    const prefix = this.configService.isProduction ? 'gf_live' : 'gf_test';
    const randomBytes = crypto.randomBytes(32).toString('base64url');
    return `${prefix}_${randomBytes}`;
  }

  /**
   * Compute a fingerprint (SHA-256 of the first 16 chars) for fast indexed lookup.
   */
  computeFingerprint(plainKey: string): string {
    return crypto
      .createHash('sha256')
      .update(plainKey.substring(0, 16))
      .digest('hex');
  }

  /**
   * Hash an API key for storage
   */
  hashApiKey(key: string): Promise<string> {
    return bcrypt.hash(key, 10);
  }

  /**
   * Verify an API key against its hash
   */
  verifyApiKey(plainKey: string, hashedKey: string): Promise<boolean> {
    return bcrypt.compare(plainKey, hashedKey);
  }

  /**
   * Create a new API key with hashing. With `transaction` the row is written
   * inside it; rotateWithKey then leaves cache invalidation to the caller
   * (invalidateRotationCaches, after commit).
   */
  async createWithKey(
    createApiKeyDto: CreateApiKeyDto & {
      userId: string;
      organizationId: string;
    },
    trustedOrigin?: ActionOrigin.CLI | ActionOrigin.MCP | ActionOrigin.UI,
    transaction?: Prisma.TransactionClient,
  ): Promise<{ apiKey: ApiKeyDocument; plainKey: string }> {
    const { allowedBrandIds, ...keyFields } = createApiKeyDto;
    const scopes = keyFields.scopes ?? [...DEFAULT_API_KEY_SCOPES];
    this.assertValidScopes(scopes);
    assertBrandKitWriteGrant(
      { ...keyFields, allowedBrandIds, scopes },
      trustedOrigin,
    );
    await this.assertValidDefaultBrandId(
      keyFields.organizationId,
      keyFields.defaultBrandId,
    );
    await this.assertValidAllowedBrandIds(
      keyFields.organizationId,
      allowedBrandIds,
      keyFields.defaultBrandId,
    );

    const plainKey = this.generateApiKey();
    const hashedKey = await this.hashApiKey(plainKey);
    const keyFingerprint = this.computeFingerprint(plainKey);

    const apiKeyData = {
      ...keyFields,
      isRevoked: false,
      key: hashedKey,
      keyFingerprint,
      keyLastFour: plainKey.slice(-4),
      metadata: this.buildApiKeyMetadata(
        createApiKeyDto,
        keyFingerprint,
        trustedOrigin,
      ),
      rateLimit: keyFields.rateLimit || 60,
      scopes,
      usageCount: 0,
    };

    const apiKey = transaction
      ? this.normalizeDocument(
          await transaction.apiKey.create({
            data: this.normalizeData(
              apiKeyData,
            ) as Prisma.ApiKeyUncheckedCreateInput,
          }),
        )
      : await this.create(apiKeyData);

    // Return both the document and the plain key (only shown once)
    return { apiKey: apiKey, plainKey };
  }

  async rotateWithKey(
    keyId: string,
    createApiKeyDto: CreateApiKeyDto & {
      userId: string;
      organizationId: string;
    },
    trustedOrigin?: ActionOrigin.CLI | ActionOrigin.MCP | ActionOrigin.UI,
    transaction?: Prisma.TransactionClient,
  ): Promise<{ apiKey: ApiKeyDocument; plainKey: string }> {
    const replacement = await this.createWithKey(
      createApiKeyDto,
      trustedOrigin,
      transaction,
    );

    if (transaction) {
      await transaction.apiKey.updateMany({
        data: { isRevoked: true, revokedAt: new Date() },
        where: { id: keyId, organizationId: createApiKeyDto.organizationId },
      });
      return replacement;
    }

    try {
      await this.revoke(keyId);
    } catch (error) {
      // Roll the replacement back so the credential never has two active keys.
      try {
        await this.revoke(replacement.apiKey.id);
      } catch (cleanupError) {
        this.logger?.error('Failed to clean up replacement API key', {
          cleanupError,
          originalKeyId: keyId,
          replacementKeyId: replacement.apiKey.id,
        });
      }

      throw error;
    }

    // Cache invalidation is best-effort: a Redis failure must never revoke the
    // freshly issued replacement.
    try {
      await this.invalidateRotationCaches(
        createApiKeyDto.organizationId,
        keyId,
        replacement.apiKey.id,
      );
    } catch (cacheError) {
      this.logger?.error('Failed to invalidate API key caches after rotation', {
        cacheError,
        originalKeyId: keyId,
        replacementKeyId: replacement.apiKey.id,
      });
    }

    return replacement;
  }

  async invalidateRotationCaches(
    organizationId: string,
    originalKeyId: string,
    replacementKeyId: string,
  ): Promise<void> {
    await this.invalidateVerificationCache(originalKeyId);
    await this.cacheInvalidationService.invalidate(
      CACHE_PATTERNS.API_KEYS_LIST(organizationId),
      CACHE_PATTERNS.API_KEYS_SINGLE(originalKeyId),
      CACHE_PATTERNS.API_KEYS_SINGLE(replacementKeyId),
    );
    await this.cacheInvalidationService.invalidateByTags([CACHE_TAGS.API_KEYS]);
  }

  /**
   * Evict cached plain-key verification entries for `keyId`. Called on revoke,
   * update, delete, rotation, and active-organization switch so changes take
   * effect immediately.
   */
  async invalidateVerificationCache(keyId: string): Promise<void> {
    const client = this.redisService?.getPublisher?.();
    if (!client) {
      return;
    }

    const indexKey = `${ApiKeysService.VERIFY_CACHE_ID_PREFIX}${keyId}`;
    try {
      const verifyKeys = await client.smembers(indexKey);
      const keysToDelete =
        verifyKeys.length > 0 ? [...verifyKeys, indexKey] : [indexKey];
      await client.unlink(...keysToDelete);
    } catch (error: unknown) {
      this.logger?.warn('Failed to invalidate API key verification cache', {
        error: (error as Error)?.message,
        keyId,
      });
    }
  }

  override async patch(
    id: string,
    updateDto: Partial<UpdateApiKeyDto> | Record<string, unknown>,
    populate: PopulateInput = [],
  ): Promise<ApiKeyDocument> {
    const updated = await super.patch(id, updateDto, populate);
    await this.invalidateVerificationCache(id);
    return updated;
  }

  override async remove(id: string): Promise<ApiKeyDocument | null> {
    const removed = await super.remove(id);
    await this.invalidateVerificationCache(id);
    return removed;
  }

  private computePlainKeyHash(plainKey: string): string {
    return crypto.createHash('sha256').update(plainKey).digest('hex');
  }

  private reviveCachedApiKey(raw: string): ApiKeyDocument | null {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.id !== 'string'
      ) {
        return null;
      }
      for (const dateField of [
        'createdAt',
        'updatedAt',
        'expiresAt',
        'lastUsedAt',
        'revokedAt',
      ] as const) {
        const value = parsed[dateField];
        if (typeof value === 'string') {
          parsed[dateField] = new Date(value);
        }
      }
      return parsed as unknown as ApiKeyDocument;
    } catch {
      return null;
    }
  }

  private async readVerifiedKeyCache(
    verifyKey: string,
    now: Date,
  ): Promise<ApiKeyDocument | null> {
    const client = this.redisService?.getPublisher?.();
    if (!client) {
      return null;
    }

    try {
      const cached = await client.get(verifyKey);
      if (!cached) {
        return null;
      }
      const doc = this.reviveCachedApiKey(cached);
      if (!doc || doc.isRevoked) {
        return null;
      }
      if (doc.expiresAt && doc.expiresAt.getTime() <= now.getTime()) {
        return null;
      }
      return doc;
    } catch (error: unknown) {
      this.logger?.warn('Failed to read API key verification cache', {
        error: (error as Error)?.message,
      });
      return null;
    }
  }

  private async writeVerifiedKeyCache(
    verifyKey: string,
    apiKey: ApiKeyDocument,
    now: Date,
  ): Promise<void> {
    const client = this.redisService?.getPublisher?.();
    if (!client) {
      return;
    }

    let ttlSeconds = ApiKeysService.VERIFY_CACHE_TTL_SECONDS;
    if (apiKey.expiresAt) {
      const remainingSeconds = Math.floor(
        (apiKey.expiresAt.getTime() - now.getTime()) / 1000,
      );
      if (remainingSeconds <= 0) {
        return;
      }
      ttlSeconds = Math.min(ttlSeconds, remainingSeconds);
    }

    const indexKey = `${ApiKeysService.VERIFY_CACHE_ID_PREFIX}${apiKey.id}`;
    try {
      const pipeline = client.pipeline();
      pipeline.setex(verifyKey, ttlSeconds, JSON.stringify(apiKey));
      pipeline.sadd(indexKey, verifyKey);
      pipeline.expire(indexKey, ttlSeconds);
      await pipeline.exec();
    } catch (error: unknown) {
      this.logger?.warn('Failed to write API key verification cache', {
        apiKeyId: apiKey.id,
        error: (error as Error)?.message,
      });
    }
  }

  /**
   * Find an API key by its plain text value.
   * Checks a short-TTL Redis verification cache keyed by sha256(plainKey) first,
   * then falls back to an O(1) indexed fingerprint lookup + bcrypt verification.
   */
  async findByKey(plainKey: string): Promise<ApiKeyDocument | null> {
    const now = new Date();
    const verifyKey = `${ApiKeysService.VERIFY_CACHE_PREFIX}${this.computePlainKeyHash(plainKey)}`;

    const cached = await this.readVerifiedKeyCache(verifyKey, now);
    if (cached) {
      return cached;
    }

    const fingerprint = this.computeFingerprint(plainKey);

    // Indexed fingerprint lookup (no unbounded legacy full-table bcrypt scan).
    const fingerprintMatches = await this.delegate.findMany({
      where: {
        isRevoked: false,
        keyFingerprint: fingerprint,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      take: 10,
    });

    // Note: this method intentionally does NOT bump lastUsedAt/usageCount.
    // Callers that authenticate a real request (ApiKeyAuthGuard) call
    // updateLastUsed() themselves with the request's clientIp — doing it here
    // too used to write the same row twice per request. Callers that don't
    // represent genuine key usage (e.g. the /validate test endpoint, the
    // GitHub secret-scanning auto-revoke flow) simply no longer register a
    // "used" event, which is the correct behavior for them.
    for (const key of fingerprintMatches as ApiKeyDocument[]) {
      const isValid = await this.verifyApiKey(plainKey, key.key);
      if (isValid) {
        await this.writeVerifiedKeyCache(verifyKey, key, now);
        return key;
      }
    }

    return null;
  }

  /**
   * Re-read a previously authenticated key by id. Telegram caches `apiKeyId`
   * after `/connect` and must drop the chat identity when the row is revoked
   * or expired — without storing the plaintext secret.
   */
  async findActiveById(id: string): Promise<ApiKeyDocument | null> {
    const now = new Date();
    const matches = await this.delegate.findMany({
      take: 1,
      where: {
        id,
        isRevoked: false,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });

    return (matches[0] as ApiKeyDocument | undefined) ?? null;
  }

  /**
   * Re-read a key by id for the OAuth refresh flow only, ignoring `expiresAt`.
   * A refresh token outlives the access key it renews, so the key may already
   * be expired when it is exchanged. Revoked keys are still excluded, and the
   * result must never be used to authenticate a request.
   */
  async findUnrevokedById(id: string): Promise<ApiKeyDocument | null> {
    const matches = await this.delegate.findMany({
      take: 1,
      where: { id, isRevoked: false },
    });
    return (matches[0] as ApiKeyDocument | undefined) ?? null;
  }

  /**
   * Update last used timestamp and increment usage count.
   * Throttled per key (1 DB write per 60s window) with non-blocking persistence
   * so high-QPS API keys never synchronously block HTTP on `UPDATE api_keys`.
   * Requests arriving inside the throttle window accumulate their usage count
   * and flush it on the next write.
   */
  async updateLastUsed(keyId: string, ip?: string): Promise<void> {
    const client = this.redisService?.getPublisher?.();
    let incrementBy = 1;

    if (client) {
      const gateKey = `${ApiKeysService.LAST_USED_GATE_PREFIX}${keyId}`;
      const pendingKey = `${ApiKeysService.LAST_USED_PENDING_PREFIX}${keyId}`;
      try {
        const acquired = await client.set(
          gateKey,
          '1',
          'EX',
          ApiKeysService.LAST_USED_THROTTLE_SECONDS,
          'NX',
        );
        if (acquired !== 'OK') {
          const pipeline = client.pipeline();
          pipeline.incr(pendingKey);
          pipeline.expire(
            pendingKey,
            ApiKeysService.LAST_USED_THROTTLE_SECONDS * 60,
          );
          await pipeline.exec();
          return;
        }

        const pendingRaw = await client.getdel(pendingKey);
        const pendingCount = pendingRaw ? Number.parseInt(pendingRaw, 10) : 0;
        if (Number.isFinite(pendingCount) && pendingCount > 0) {
          incrementBy += pendingCount;
        }
      } catch (error: unknown) {
        this.logger?.warn(
          'API key lastUsed throttle fallback due to Redis error',
          {
            error: (error as Error)?.message,
            keyId,
          },
        );
      }
    } else {
      const nowMs = Date.now();
      const windowMs = ApiKeysService.LAST_USED_THROTTLE_SECONDS * 1000;
      const throttleMap = this.localLastUsedThrottle;
      if (throttleMap) {
        const entry = throttleMap.get(keyId);
        if (entry && nowMs - entry.lastFlushedAtMs < windowMs) {
          entry.pendingCount += 1;
          return;
        }
        if (entry) {
          incrementBy += entry.pendingCount;
        } else if (
          throttleMap.size >= ApiKeysService.LOCAL_THROTTLE_MAX_ENTRIES
        ) {
          const oldest = throttleMap.keys().next().value;
          if (oldest) {
            throttleMap.delete(oldest);
          }
        }
        throttleMap.set(keyId, { lastFlushedAtMs: nowMs, pendingCount: 0 });
      }
    }

    void this.delegate
      .update({
        where: { id: keyId },
        data: {
          usageCount: { increment: incrementBy },
          lastUsedAt: new Date(),
          lastUsedIp: ip,
        },
      })
      .catch((error: unknown) => {
        this.logger?.warn('Failed to update API key lastUsedAt', {
          error: (error as Error)?.message,
          keyId,
        });
      });
  }

  resolveActionOrigin(
    apiKey: Pick<
      ApiKeyDocument,
      'keyFingerprint' | 'metadata' | 'organizationId' | 'userId'
    >,
  ): ActionOrigin {
    const metadata =
      apiKey.metadata &&
      typeof apiKey.metadata === 'object' &&
      !Array.isArray(apiKey.metadata)
        ? (apiKey.metadata as Record<string, unknown>)
        : {};
    const origin = metadata[API_KEY_ACTION_ORIGIN_METADATA_KEY];
    const proof = metadata[API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY];
    if (
      (origin !== ActionOrigin.CLI &&
        origin !== ActionOrigin.MCP &&
        origin !== ActionOrigin.UI) ||
      typeof proof !== 'string'
    ) {
      return ActionOrigin.API;
    }

    const expected = this.signActionOrigin(
      origin,
      apiKey.userId,
      apiKey.organizationId,
      apiKey.keyFingerprint,
    );
    if (!expected || expected.length !== proof.length) {
      return ActionOrigin.API;
    }

    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(proof))
      ? origin
      : ActionOrigin.API;
  }

  isMcpOAuthSession(apiKey: ApiKeyDocument): boolean {
    const metadata =
      apiKey.metadata &&
      typeof apiKey.metadata === 'object' &&
      !Array.isArray(apiKey.metadata)
        ? (apiKey.metadata as Record<string, unknown>)
        : {};
    return metadata.kind === MCP_OAUTH_SESSION_KIND;
  }

  /** Whether the user let this MCP session move between their organizations. */
  canSwitchOrganizations(apiKey: ApiKeyDocument): boolean {
    return (
      this.isMcpOAuthSession(apiKey) &&
      (apiKey.metadata as Record<string, unknown>)[
        MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY
      ] === true
    );
  }

  /**
   * The organization this key acts in right now. The key row never moves
   * organizations; a switchable MCP session records the chosen organization in
   * its metadata, and it is honoured only while the user is still an active
   * member there. Anything else falls back to the organization the key was
   * issued for.
   */
  async resolveEffectiveOrganizationId(
    apiKey: ApiKeyDocument,
    requestedOrganizationId?: string,
  ): Promise<string> {
    if (!this.canSwitchOrganizations(apiKey)) {
      if (
        requestedOrganizationId &&
        requestedOrganizationId !== apiKey.organizationId
      ) {
        throw new ForbiddenException(
          'This connection is limited to one organization',
        );
      }
      return apiKey.organizationId;
    }

    // One call may name another organization without moving the connection.
    // An organization the user cannot act in is an error, not a fallback: a
    // generation must never land in a different organization than asked for.
    if (requestedOrganizationId) {
      if (requestedOrganizationId === apiKey.organizationId) {
        return apiKey.organizationId;
      }
      if (
        !(await this.hasActiveMembership(
          apiKey.userId,
          requestedOrganizationId,
        ))
      ) {
        throw new ForbiddenException(
          'You are not an active member of the requested organization',
        );
      }
      return requestedOrganizationId;
    }

    const active = (apiKey.metadata as Record<string, unknown>)[
      MCP_ACTIVE_ORGANIZATION_METADATA_KEY
    ];
    if (
      typeof active !== 'string' ||
      active.length === 0 ||
      active === apiKey.organizationId
    ) {
      return apiKey.organizationId;
    }

    return (await this.hasActiveMembership(apiKey.userId, active))
      ? active
      : apiKey.organizationId;
  }

  /**
   * Point a switchable MCP session at another organization the user belongs
   * to. Returns false when the session may not switch or the user has no live
   * membership there; the caller turns that into a 403.
   */
  async switchActiveOrganization(
    apiKey: ApiKeyDocument,
    organizationId: string,
  ): Promise<boolean> {
    if (
      !this.canSwitchOrganizations(apiKey) ||
      !(await this.hasActiveMembership(apiKey.userId, organizationId))
    ) {
      return false;
    }

    // The row belongs to its issued organization, whichever one the request
    // is currently acting in, so write it under that tenant.
    await runWithTenantContext({ organizationId: apiKey.organizationId }, () =>
      this.delegate.update({
        where: { id: apiKey.id, organizationId: apiKey.organizationId },
        data: {
          metadata: {
            ...(apiKey.metadata as Record<string, unknown>),
            [MCP_ACTIVE_ORGANIZATION_METADATA_KEY]: organizationId,
          } as Prisma.InputJsonValue,
        },
      }),
    );
    await this.invalidateVerificationCache(apiKey.id);
    return true;
  }

  // Organization is a root model, so this relation-filtered read does not
  // inherit the request tenant; the member filter is the tenant boundary.
  private async hasActiveMembership(
    userId: string,
    organizationId: string,
  ): Promise<boolean> {
    const organization = await this.prisma.organization.findFirst({
      select: { id: true },
      where: {
        id: organizationId,
        isDeleted: false,
        members: { some: { userId, isActive: true, isDeleted: false } },
      },
    });
    return organization !== null;
  }

  readMcpAccessMode(apiKey: ApiKeyDocument): McpAccessMode {
    if (!this.isMcpOAuthSession(apiKey)) return 'standard';
    const metadata = apiKey.metadata as Record<string, unknown>;
    return mostRestrictiveMcpAccessMode(
      metadata.mcpAccessMode,
      typeof metadata.resource === 'string'
        ? resolveMcpAccessModeForResource(metadata.resource)
        : 'claude',
    );
  }

  hasTrustedMcpOriginProof(supplied: unknown, requireProof = false): boolean {
    if (!requireProof && !isCloudDeployment()) {
      return true;
    }

    return isTrustedMcpOriginProof(
      this.configService.get('GENFEEDAI_API_KEY'),
      supplied,
    );
  }

  private buildApiKeyMetadata(
    dto: Pick<CreateApiKeyDto, 'allowedBrandIds' | 'metadata'> & {
      organizationId: string;
      userId: string;
    },
    keyFingerprint: string,
    trustedOrigin?: ActionOrigin.CLI | ActionOrigin.MCP | ActionOrigin.UI,
  ): Record<string, unknown> | undefined {
    // The brand allowlist comes only from the validated field, never from
    // caller metadata, so it always names live brands of this organization.
    const {
      [API_KEY_ALLOWED_BRANDS_METADATA_KEY]: _untrustedAllowedBrands,
      ...metadataWithoutBrands
    } = dto.metadata ?? {};
    const brandMetadata = dto.allowedBrandIds
      ? { [API_KEY_ALLOWED_BRANDS_METADATA_KEY]: [...dto.allowedBrandIds] }
      : {};
    const metadata = this.buildOriginMetadata(
      { ...dto, metadata: dto.metadata ? metadataWithoutBrands : undefined },
      keyFingerprint,
      trustedOrigin,
    );
    return metadata || dto.allowedBrandIds
      ? { ...metadata, ...brandMetadata }
      : undefined;
  }

  private buildOriginMetadata(
    dto: Pick<CreateApiKeyDto, 'metadata'> & {
      organizationId: string;
      userId: string;
    },
    keyFingerprint: string,
    trustedOrigin?: ActionOrigin.CLI | ActionOrigin.MCP | ActionOrigin.UI,
  ): Record<string, unknown> | undefined {
    const {
      [API_KEY_ACTION_ORIGIN_METADATA_KEY]: _untrustedOrigin,
      [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: _untrustedProof,
      [CONNECT_GENFEED_VERIFICATION_METADATA_KEY]:
        _untrustedConnectGenfeedVerification,
      ...untrustedMetadata
    } = dto.metadata ?? {};
    // Organization switching is granted only by the OAuth consent flow, which
    // issues its keys with a trusted origin; a caller-supplied value is dropped.
    const {
      [MCP_ACTIVE_ORGANIZATION_METADATA_KEY]: _untrustedActiveOrganization,
      [MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY]: _untrustedCanSwitch,
      ...unprivilegedMetadata
    } = untrustedMetadata;
    const safeMetadata = trustedOrigin
      ? untrustedMetadata
      : unprivilegedMetadata;
    if (!trustedOrigin) {
      return dto.metadata ? safeMetadata : undefined;
    }

    const proof = this.signActionOrigin(
      trustedOrigin,
      dto.userId,
      dto.organizationId,
      keyFingerprint,
    );
    if (!proof) {
      throw new InternalServerErrorException(
        'Action-origin signing is unavailable for trusted API key issuance.',
      );
    }
    return {
      ...safeMetadata,
      [API_KEY_ACTION_ORIGIN_METADATA_KEY]: trustedOrigin,
      [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: proof,
    };
  }

  private signActionOrigin(
    origin: ActionOrigin.CLI | ActionOrigin.MCP | ActionOrigin.UI,
    userId: string,
    organizationId: string,
    keyFingerprint: string | null,
  ): string | undefined {
    const secret =
      this.configService.get('GENFEEDAI_API_KEY') ||
      this.configService.get('BETTER_AUTH_SECRET');
    if (typeof secret !== 'string' || secret.length === 0) {
      return undefined;
    }

    return crypto
      .createHmac('sha256', secret)
      .update(`${origin}:${userId}:${organizationId}:${keyFingerprint ?? ''}`)
      .digest('base64url');
  }

  /** Revoke an API key */
  revoke(keyId: string): Promise<ApiKeyDocument | null> {
    return this.patch(keyId, {
      isRevoked: true,
      revokedAt: new Date(),
    } as unknown as Partial<UpdateApiKeyDto>);
  }

  /** Reject scopes the platform does not define, including the wildcard "*". */
  assertValidScopes(scopes: readonly string[]): void {
    const invalid = scopes.filter((scope) => !KNOWN_API_KEY_SCOPES.has(scope));
    if (invalid.length > 0) {
      throw new BadRequestException(
        `Unknown or disallowed API key scope(s): ${invalid.join(', ')}`,
      );
    }
  }

  /**
   * Check if an API key has a specific scope. Membership is exact — there is no
   * wildcard: a key only satisfies checks for scopes explicitly granted to it.
   */
  hasScope(apiKey: ApiKeyDocument, scope: string): boolean {
    return apiKey.scopes.includes(scope);
  }

  /**
   * Validate IP restriction
   */
  isIpAllowed(apiKey: ApiKeyDocument, ip: string): boolean {
    if (!apiKey.allowedIps || apiKey.allowedIps.length === 0) {
      return true; // No IP restriction
    }
    return apiKey.allowedIps.includes(ip);
  }

  /**
   * Resolve the effective per-minute request ceiling for an API-key request.
   *
   * In managed cloud, the org's subscription tier governs ("Model B"): the tier
   * limit overrides the per-key value, so a downgraded org is throttled to its
   * current entitlement. `null` = no platform-enforced ceiling (Enterprise
   * custom); `0` = the tier has no API access at all.
   *
   * In self-hosted / community / desktop deployments there are no tiers, so the
   * historical per-key limit is honored unchanged (a falsy per-key limit stays
   * "unlimited", matching the prior behavior).
   */
  async resolveEffectiveRateLimit(
    apiKey: ApiKeyDocument,
  ): Promise<number | null> {
    if (!isCloudDeployment()) {
      return apiKey.rateLimit || null;
    }

    const tier = await this.resolveOrganizationTier(apiKey.organizationId);
    return getApiRateLimitForTier(tier);
  }

  /**
   * Read the org's subscription tier from OrganizationSetting, scoped by the
   * (unique) organizationId — the tenant boundary for this lookup. Returns null
   * when no org/setting is found (default-deny in cloud).
   */
  private async resolveOrganizationTier(
    organizationId: string | null | undefined,
  ): Promise<string | null> {
    if (!organizationId) {
      return null;
    }

    const setting = await this.prisma.organizationSetting.findUnique({
      select: { subscriptionTier: true },
      where: { organizationId },
    });

    return setting?.subscriptionTier ?? null;
  }

  /**
   * Check rate limit using an atomic Redis sliding-window Lua script (one
   * round trip instead of four sequential ZREMRANGEBYSCORE/ZCARD/ZADD/EXPIRE
   * calls). The effective limit is the org's per-tier ceiling in managed
   * cloud, or the per-key limit off cloud. `allowed` is false when the limit
   * is exceeded or the org's tier has no API access.
   */
  async checkRateLimit(apiKey: ApiKeyDocument): Promise<ApiKeyRateLimitResult> {
    const effectiveLimit = await this.resolveEffectiveRateLimit(apiKey);

    // No platform-enforced ceiling (Enterprise custom, or non-cloud unlimited).
    if (effectiveLimit === null) {
      return { allowed: true, limit: null, retryAfterSeconds: 0 };
    }

    // A zero/negative ceiling means the tier has no API access → deny.
    if (effectiveLimit <= 0) {
      this.logger?.warn('API key request denied — tier lacks API access', {
        apiKeyId: apiKey.id,
        organizationId: apiKey.organizationId,
      });
      return {
        allowed: false,
        limit: effectiveLimit,
        retryAfterSeconds: Math.ceil(
          ApiKeysService.RATE_LIMIT_WINDOW_MS / 1000,
        ),
      };
    }

    const client = this.redisService.getPublisher();
    if (!client) {
      // Redis unavailable - allow request but log warning
      this.logger?.warn(
        'Redis unavailable for rate limiting, allowing request',
      );
      return { allowed: true, limit: effectiveLimit, retryAfterSeconds: 0 };
    }

    const key = `rateLimit:${apiKey.id}`;
    const now = Date.now();
    const windowStart = now - ApiKeysService.RATE_LIMIT_WINDOW_MS;
    const ttlSeconds =
      Math.ceil(ApiKeysService.RATE_LIMIT_WINDOW_MS / 1000) + 10;
    // Timestamp + random suffix to ensure unique members
    const member = `${now}:${crypto.randomBytes(4).toString('hex')}`;

    try {
      const raw = (await client.eval(
        ApiKeysService.RATE_LIMIT_LUA,
        1,
        key,
        String(now),
        String(windowStart),
        String(effectiveLimit),
        member,
        String(ttlSeconds),
      )) as [number, number, string];

      const [allowedFlag, requestCount, referenceScore] = raw;

      if (allowedFlag === 1) {
        return { allowed: true, limit: effectiveLimit, retryAfterSeconds: 0 };
      }

      this.logger?.warn('API key rate limit exceeded', {
        apiKeyId: apiKey.id,
        limit: effectiveLimit,
        requestCount,
      });

      const oldestScoreMs = Number(referenceScore) || now;
      const resetAtMs = oldestScoreMs + ApiKeysService.RATE_LIMIT_WINDOW_MS;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((resetAtMs - now) / 1000),
      );

      return { allowed: false, limit: effectiveLimit, retryAfterSeconds };
    } catch (error: unknown) {
      this.logger?.error('Rate limit check failed', {
        apiKeyId: apiKey.id,
        error: (error as Error)?.message,
      });
      // On Redis errors, allow the request to avoid blocking users
      return { allowed: true, limit: effectiveLimit, retryAfterSeconds: 0 };
    }
  }
}
