import { isYoutubeHiddenFrom } from '@api/action-origin/youtube-app-only.policy';
import { CacheService } from '@api/services/cache/cache.service';
import { CacheOptions } from '@api/shared/interfaces/cache/cache.interfaces';
import { RequestWithBody } from '@libs/interfaces/http.interface';
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  Logger,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, Observable, of } from 'rxjs';

/**
 * Redis-based caching interceptor that works with the @Cache decorator
 *
 * Features:
 * - Configurable TTL per endpoint
 * - Cache tags for selective invalidation
 * - Custom key generation
 * - Conditional caching
 * - Support for user-scoped caching
 *
 * Usage:
 * @Get()
 * @Cache({
 *   ttl: 300, // 5 minutes
 *   tags: ['users', 'profiles'],
 *   keyGenerator: (req) =>
 *     `user:${req.user?.id ?? 'anonymous'}:profile:${JSON.stringify(req.query)}`,
 * })
 * async getUserProfile(@CurrentUser() user: User, @Query() query: BaseQueryDto) {
 *   // This will be cached automatically
 *   return this.userService.getProfile(user.id, query);
 * }
 */
@Injectable()
export class RedisCacheInterceptor implements NestInterceptor {
  private readonly constructorName: string = String(this.constructor.name);
  private readonly logger = new Logger(RedisCacheInterceptor.name);
  /** Loads running now, by cache key. */
  private readonly inFlightLoads = new Map<string, Promise<unknown>>();
  /**
   * Requests this interceptor is working on now. The interceptor is registered
   * globally, and a controller may name it again with `@UseInterceptors`: the
   * same instance then runs twice for one request, the inner run with the same
   * key as the outer. The inner run would join the outer load and wait for the
   * handler that is waiting for it. It passes through instead.
   */
  private readonly takenRequests = new WeakSet<object>();

  constructor(
    private readonly cacheService: CacheService,
    private readonly reflector: Reflector,
  ) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const cacheOptions = this.reflector.get<CacheOptions>(
      'cache',
      context.getHandler(),
    );

    if (!cacheOptions) {
      // No caching configured, proceed normally
      return next.handle();
    }

    // Disable cache if TTL is 0 or negative
    if (cacheOptions.ttl !== undefined && cacheOptions.ttl <= 0) {
      this.logger.debug('Cache disabled: TTL is 0 or negative');
      return next.handle();
    }

    const request = context.switchToHttp().getRequest();

    // A brand-limited key sees fewer rows than the callers its cache key is
    // shared with (the key acts as its owner), so it neither reads nor fills.
    if (request.user?.allowedBrandIds) {
      return next.handle();
    }

    // A preview token asks for unpublished content. Cache keys are built from
    // the public identifiers only, so serving or storing a preview response
    // would hand that content to the next anonymous caller.
    if (request.query?.previewToken) {
      this.logger.debug('Skipping cache for preview mode request');
      return next.handle();
    }

    if (this.takenRequests.has(request)) {
      return next.handle();
    }
    this.takenRequests.add(request);
    try {
      return await this.interceptRequest(context, cacheOptions, request, next);
    } finally {
      this.takenRequests.delete(request);
    }
  }

  private async interceptRequest(
    context: ExecutionContext,
    cacheOptions: CacheOptions,
    request: RequestWithBody,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const requestKey = this.generateCacheKey(context, cacheOptions, request);

    // A keyGenerator may opt out of caching per-request by returning an empty
    // key (e.g. the images list route caches only its `latest=true` shorthand).
    if (!requestKey) {
      this.logger.debug('Skipping cache: empty cache key');
      return next.handle();
    }

    // The app's response may hold YouTube data that an outside caller never
    // gets, so the two are stored apart. Tags still invalidate both.
    const cacheKey = isYoutubeHiddenFrom()
      ? `without-youtube:${requestKey}`
      : requestKey;

    // Only the cache read may fall back to running the handler. The handler
    // runs outside any catch so its own error reaches the client unchanged and
    // its side effects run once.
    try {
      const cachedResult = await this.cacheService.get(cacheKey);

      if (cachedResult != null) {
        this.logger.debug(`Cache hit for key: ${cacheKey}`);
        return of(cachedResult);
      }

      this.logger.debug(`Cache miss for key: ${cacheKey}`);
    } catch (error: unknown) {
      this.logger.error(`${this.constructorName} failed`, error);
      return next.handle();
    }

    // A request that misses while a load for the same key is running waits for
    // it instead of running the handler again. On a small site most page
    // builds arrive on an expired key together, so without this each of them
    // paid for its own database lookup. Nothing awaits between the cache read
    // above and the registration below, so only the first miss starts a load.
    const inFlight = this.inFlightLoads.get(cacheKey);
    if (inFlight) {
      this.logger.debug(`Joining the load in flight for key: ${cacheKey}`);
      return of(await inFlight);
    }

    const load = this.load(cacheKey, cacheOptions, next);
    this.inFlightLoads.set(cacheKey, load);
    try {
      return of(await load);
    } finally {
      // Removed on success and on error, so a failed load is never reused and
      // the next request runs the handler again.
      this.inFlightLoads.delete(cacheKey);
    }
  }

  private async load(
    cacheKey: string,
    cacheOptions: CacheOptions,
    next: CallHandler,
  ): Promise<unknown> {
    let epochs: string[] | null;
    try {
      // Read before the handler runs: an invalidation that lands while the
      // handler is reading must stop its result from being stored.
      epochs = await this.cacheService.readTagEpochs(cacheOptions.tags ?? []);
    } catch (error: unknown) {
      this.logger.error(`${this.constructorName} failed`, error);
      return firstValueFrom(next.handle());
    }

    const result = await firstValueFrom(next.handle());

    try {
      if (this.shouldCacheResult(result, cacheOptions)) {
        // The response is already built, so it does not wait for the Redis
        // write (SETEX plus one SADD per tag). A failed write only costs the
        // next request a miss.
        void this.storeResult(cacheKey, result, cacheOptions, epochs);
      }
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} failed to store ${cacheKey}`,
        error,
      );
    }

    return result;
  }

  private async storeResult(
    cacheKey: string,
    result: unknown,
    cacheOptions: CacheOptions,
    epochs: string[] | null,
  ): Promise<void> {
    try {
      if (cacheOptions.tags?.length) {
        // Every response stored with tags is guarded: without epochs the cache
        // cannot prove the value is current, so it is not stored at all.
        if (epochs) {
          await this.cacheService.setUnlessTagsInvalidated(
            cacheKey,
            result,
            { tags: cacheOptions.tags ?? [], ttl: cacheOptions.ttl },
            epochs,
          );
        }
        return;
      }
      await this.cacheService.set(cacheKey, result, {
        tags: cacheOptions.tags,
        ttl: cacheOptions.ttl,
      });
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} failed to store ${cacheKey}`,
        error,
      );
    }
  }

  /**
   * Generate cache key from context and options
   */
  private generateCacheKey(
    context: ExecutionContext,
    options: CacheOptions,
    request: RequestWithBody,
  ): string {
    if (options.keyGenerator) {
      return options.keyGenerator(request);
    }

    // Default key generation
    const controller = context.getClass().name;
    const method = context.getHandler().name;
    const route = request.route?.path || request.url;
    const user = request.user?.id || 'anonymous';

    // Include query parameters in key for GET requests
    let queryString = '';
    if (request.method === 'GET' && Object.keys(request.query).length > 0) {
      const queryParams = request.query;
      const sortedQuery = Object.keys(queryParams)
        .sort()
        .reduce<Record<string, unknown>>((result, key) => {
          result[key] = queryParams[key];
          return result;
        }, {});
      queryString = `:query:${JSON.stringify(sortedQuery)}`;
    }

    // Include normalized request body for non-GET requests
    let bodyString = '';
    if (request.method !== 'GET') {
      const serializedBody = this.serializeRequestBody(request.body);
      if (serializedBody) {
        bodyString = `:body:${serializedBody}`;
      }
    }

    return `${controller}:${method}:${route}:user:${user}${queryString}${bodyString}`;
  }

  /**
   * Serialize request bodies into a consistent string for cache keys
   */
  private serializeRequestBody(body: unknown): string | null {
    if (body == null) {
      return null;
    }

    if (typeof body === 'string' || typeof body === 'number') {
      return JSON.stringify(body);
    }

    if (typeof body === 'boolean') {
      return body ? 'true' : 'false';
    }

    if (Array.isArray(body)) {
      if (body.length === 0) {
        return '[]';
      }
      return this.serializeForCache(body);
    }

    if (body instanceof Date) {
      return JSON.stringify(body.toISOString());
    }

    if (typeof body === 'object') {
      const entries = Object.entries(body as Record<string, unknown>).filter(
        ([, value]) => value !== undefined,
      );

      if (entries.length === 0) {
        return null;
      }

      const normalizedBody = Object.fromEntries(entries) as Record<
        string,
        unknown
      >;
      return this.serializeForCache(normalizedBody);
    }

    return JSON.stringify(body);
  }

  private serializeForCache(value: unknown): string {
    if (value == null) {
      return 'null';
    }

    if (Array.isArray(value)) {
      const serializedItems = value.map((item) => this.serializeForCache(item));
      return `[${serializedItems.join(',')}]`;
    }

    if (value instanceof Date) {
      return JSON.stringify(value.toISOString());
    }

    if (typeof value === 'object') {
      const sortedEntries = Object.entries(value as Record<string, unknown>)
        .filter(([, entryValue]) => entryValue !== undefined)
        .sort(([keyA], [keyB]) => keyA.localeCompare(keyB))
        .map(
          ([key, entryValue]) =>
            `${JSON.stringify(key)}:${this.serializeForCache(entryValue)}`,
        );
      return `{${sortedEntries.join(',')}}`;
    }

    return JSON.stringify(value);
  }

  /**
   * Check if result should be cached based on options
   */
  private shouldCacheResult(result: unknown, options: CacheOptions): boolean {
    // Don't cache null/undefined unless explicitly allowed
    if (result == null && !options.cacheNullValues) {
      return false;
    }

    if (options.condition && !options.condition(result)) {
      return false;
    }

    return true;
  }
}
