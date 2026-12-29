import process from 'node:process';
import {
  FILES_REQUEST_TIMEOUT_MS,
  sendFilesRequest,
} from '@api/services/files-microservice/client/files-request-retry.util';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { filesServiceAuthHeaders } from '@libs/auth/files-service-key';
import { ConfigService } from '@libs/config/config.service';
import type {
  DegradedDependency,
  HealthContributor,
  ReadinessSnapshot,
} from '@libs/health/health-contributor.interface';
import { LoggerService } from '@libs/logger/logger.service';
import {
  buildIoRedisClientOptions,
  parseRedisConnection,
  redisReconnectBackoff,
} from '@libs/redis/redis-connection.utils';
import { isInProcessRedis } from '@libs/redis/redis-driver';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpService } from '@nestjs/axios';
import {
  HttpException,
  HttpStatus,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import Redis from 'ioredis';
import { firstValueFrom } from 'rxjs';

const TRAILING_SLASHES_PATTERN = /\/+$/;

export interface ServiceHealth {
  name: string;
  url: string;
  status: 'healthy' | 'unhealthy' | 'unknown';
  responseTime?: number;
  error?: string;
}

type MicroserviceUrlKey =
  | 'GENFEEDAI_MICROSERVICES_FILES_URL'
  | 'GENFEEDAI_MICROSERVICES_MCP_URL'
  | 'GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL';

@Traced()
@Injectable()
export class MicroservicesService implements OnModuleInit, HealthContributor {
  private readonly constructorName: string = String(this.constructor.name);
  private static readonly REDIS_CONNECT_TIMEOUT_MS = 5_000;
  /** How often a peer marked degraded is probed again until it answers. */
  private static readonly DEGRADED_RECHECK_INTERVAL_MS = 60_000;
  private redisClient: Redis | null = null;
  private servicesConfig!: Map<string, { url: string; required: boolean }>;
  /**
   * Peers we currently cannot reach, keyed by service name. Written by every
   * health check (boot verification, `/health/detailed`, and each real use) and
   * read by the readiness probe, which must not do I/O of its own.
   */
  private readonly degradedDependencies = new Map<string, DegradedDependency>();
  private degradedRecheckTimer: ReturnType<typeof setInterval> | null = null;
  private isRecheckingDegraded = false;
  private isDestroyed = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.initializeServices();

    await this.initializeRedis();

    // Then verify required services. Peer microservices are checked but never
    // fatal (#3565) — only Redis can still reject here, and a process without a
    // broker cannot serve anything, so that one stays a hard boot dependency.
    try {
      await this.verifyRequiredServices();
    } catch {
      this.loggerService.error(
        'Service dependencies check failed:',
        String(this.constructor.name),
      );
      // Exit the process if service verification fails
      process.exit(1);
    }
  }

  private initializeServices() {
    const filesUrl = this.getRequiredServiceUrl(
      'GENFEEDAI_MICROSERVICES_FILES_URL',
    );
    const notificationsUrl = this.getRequiredServiceUrl(
      'GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL',
    );
    const mcpUrl = this.getRequiredServiceUrl(
      'GENFEEDAI_MICROSERVICES_MCP_URL',
    );

    // Log service configuration
    this.loggerService.log(
      `${this.constructorName} initializeServices: files=${filesUrl}, mcp=${mcpUrl}, notifications=${notificationsUrl}`,
    );

    this.servicesConfig = new Map([
      ['files', { required: true, url: filesUrl }],
      ['mcp', { required: true, url: mcpUrl }],
      ['notifications', { required: true, url: notificationsUrl }],
    ]);
  }

  private getRequiredServiceUrl(key: MicroserviceUrlKey): string {
    const value = this.configService.get(key);
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(`${key} must be configured`);
    }

    return value.trim().replace(TRAILING_SLASHES_PATTERN, '');
  }

  private getRedisLogTarget(redisUrl: string): string {
    try {
      const url = new URL(redisUrl);
      return `${url.protocol}//${url.host}`;
    } catch {
      return '[invalid Redis URL]';
    }
  }

  private async initializeRedis() {
    if (isInProcessRedis(this.configService)) {
      this.loggerService.log(
        `${this.constructorName} initializeRedis: REDIS_DRIVER=in-process — no broker connection attempted`,
      );
      return;
    }

    const redisUrl = this.configService.get('REDIS_URL');
    if (!redisUrl) {
      this.loggerService.warn(
        `${this.constructorName} initializeRedis: REDIS_URL not set — skipping (offline/self-hosted mode)`,
      );
      return;
    }

    const config = parseRedisConnection(this.configService);
    const redisLogTarget = this.getRedisLogTarget(config.url);

    this.loggerService.log(
      `${this.constructorName} initializeRedis: Connecting to Redis at ${redisLogTarget}`,
    );

    let hasConnected = false;

    try {
      this.redisClient = new Redis(
        buildIoRedisClientOptions(config, {
          connectTimeout: MicroservicesService.REDIS_CONNECT_TIMEOUT_MS,
          // Stop only when the first connection fails (the catch below drops
          // the client). After that never stop: a stopped client answers
          // "Connection is closed" until the process restarts, so the Redis
          // health check stays red long after Redis is back.
          retryStrategy: (retries) =>
            hasConnected ? redisReconnectBackoff(retries) : null,
        }),
      );

      this.redisClient.on('error', (err: Error) => {
        this.loggerService.error('Redis Client Error', err);
      });

      this.redisClient.on('connect', () => {
        this.loggerService.log('Redis Client Connected');
      });

      await this.withTimeout(
        this.redisClient.connect(),
        MicroservicesService.REDIS_CONNECT_TIMEOUT_MS,
        `${this.constructorName} initializeRedis: Redis connect timed out after ${MicroservicesService.REDIS_CONNECT_TIMEOUT_MS}ms`,
      );
      hasConnected = true;
      this.loggerService.log(
        `${this.constructorName} initializeRedis: Successfully connected to Redis`,
      );
    } catch (error: unknown) {
      this.redisClient = null;
      this.loggerService.error(
        `${this.constructorName} initializeRedis: Failed to connect to Redis at ${redisLogTarget}`,
        error,
      );
    }
  }

  private async withTimeout<T>(
    operation: Promise<T>,
    timeoutMs: number,
    timeoutMessage: string,
  ): Promise<T> {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    try {
      return await Promise.race([
        operation,
        new Promise<never>((_resolve, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error(timeoutMessage)),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  async checkRedisHealth(): Promise<boolean> {
    if (!this.redisClient) {
      return false;
    }

    try {
      await this.withTimeout(
        this.redisClient.ping(),
        MicroservicesService.REDIS_CONNECT_TIMEOUT_MS,
        'Redis health check timed out',
      );
      return true;
    } catch (error: unknown) {
      this.loggerService.error('Redis health check failed', error);
      return false;
    }
  }

  /**
   * `failureLevel` is how a failed check is logged. Boot verification retries,
   * so a peer that is still starting is a warning there; any other caller
   * means a peer that was expected to answer.
   */
  async checkServiceHealth(
    name: string,
    url: string,
    failureLevel: 'error' | 'warn' = 'error',
  ): Promise<ServiceHealth> {
    const startTime = Date.now();
    const healthUrl = `${url}/v1/health`;

    this.loggerService.log(
      `${this.constructorName} checkServiceHealth: Checking ${name} at ${healthUrl}`,
    );

    try {
      await firstValueFrom(
        this.httpService.get(healthUrl, {
          timeout: 5000,
          validateStatus: (status) => status === 200,
        }),
      );

      const responseTime = Date.now() - startTime;
      this.loggerService.log(
        `${this.constructorName} checkServiceHealth: ${name} is healthy (${responseTime}ms)`,
      );

      const health: ServiceHealth = {
        name,
        responseTime,
        status: 'healthy',
        url,
      };
      this.recordDependencyState(health);

      return health;
    } catch (error: unknown) {
      const responseTime = Date.now() - startTime;
      const err = error as Error & {
        code?: string;
        response?: { status?: number; statusText?: string };
      };
      const errorMessage = err?.message ?? 'Service unreachable';
      const errorDetails = {
        code: err?.code,
        message: errorMessage,
        stack: err?.stack,
        status: err?.response?.status,
        statusText: err?.response?.statusText,
      };

      this.loggerService[failureLevel](
        `${this.constructorName} checkServiceHealth: ${name} is unhealthy at ${healthUrl} (${responseTime}ms)`,
        errorDetails,
      );

      const health: ServiceHealth = {
        error: errorMessage,
        name,
        responseTime,
        status: 'unhealthy',
        url,
      };
      this.recordDependencyState(health);

      return health;
    }
  }

  /**
   * Single choke point for degraded-peer bookkeeping: every health check —
   * boot verification, `/health/detailed`, and each real use — funnels through
   * `checkServiceHealth`, so the registry both sets and clears here.
   */
  private recordDependencyState(health: ServiceHealth): void {
    if (health.status === 'healthy') {
      if (this.degradedDependencies.delete(health.name)) {
        this.loggerService.log(
          `${this.constructorName} recordDependencyState: ${health.name} recovered — clearing degraded mark`,
        );
      }
      if (this.degradedDependencies.size === 0) {
        this.stopDegradedRecheck();
      }
      return;
    }

    const existing = this.degradedDependencies.get(health.name);

    this.degradedDependencies.set(health.name, {
      error: health.error,
      name: health.name,
      // Keep the first failure of the current streak so operators can see how
      // long the peer has been unreachable, not just when we last retried.
      since: existing?.since ?? new Date().toISOString(),
      url: health.url,
    });
    this.startDegradedRecheck();
  }

  /**
   * The readiness probe only reads the registry, so a peer that was down while
   * this task booted (a deploy that scales files or notifications to zero, a
   * Spot replacement) would stay `degraded` forever once it is back. While any
   * peer is marked, probe the marked peers on a timer; the timer stops itself
   * as soon as the registry is empty, so a healthy task never runs it.
   */
  private startDegradedRecheck(): void {
    // A probe still pending at shutdown can fail after teardown; it must not
    // start the timer again.
    if (this.isDestroyed || this.degradedRecheckTimer) {
      return;
    }

    this.degradedRecheckTimer = setInterval(() => {
      void this.recheckDegradedDependencies();
    }, MicroservicesService.DEGRADED_RECHECK_INTERVAL_MS);
    // A pending probe must never keep the process alive on shutdown.
    this.degradedRecheckTimer.unref();
  }

  private stopDegradedRecheck(): void {
    if (this.degradedRecheckTimer) {
      clearInterval(this.degradedRecheckTimer);
      this.degradedRecheckTimer = null;
    }
  }

  private async recheckDegradedDependencies(): Promise<void> {
    if (this.isRecheckingDegraded || this.degradedDependencies.size === 0) {
      return;
    }

    this.isRecheckingDegraded = true;
    try {
      await Promise.all(
        Array.from(this.degradedDependencies.values()).map(({ name, url }) =>
          this.checkServiceHealth(name, url),
        ),
      );
    } finally {
      this.isRecheckingDegraded = false;
    }
  }

  getDegradedDependencies(): DegradedDependency[] {
    return Array.from(this.degradedDependencies.values());
  }

  /**
   * Cached, I/O-free readiness view for the probe. A degraded peer reports
   * `degraded` and still answers 200 (#3565) — recycling a task that is
   * otherwise serving traffic turns a transient DNS gap into a restart loop.
   */
  getReadiness(): ReadinessSnapshot {
    const degradedDependencies = this.getDegradedDependencies();

    return degradedDependencies.length === 0
      ? { status: 'ready' }
      : { degradedDependencies, status: 'degraded' };
  }

  /** `HealthContributor` hook — `/health/detailed` actively re-checks peers. */
  async getHealthDetails(): Promise<Record<string, unknown>> {
    const { redis, services } = await this.getHealthStatus();

    return {
      degradedDependencies: this.getDegradedDependencies(),
      redis,
      services,
    };
  }

  async checkAllServices(
    failureLevel: 'error' | 'warn' = 'error',
  ): Promise<ServiceHealth[]> {
    const healthChecks = await Promise.all(
      Array.from(this.servicesConfig.entries()).map(([name, config]) =>
        this.checkServiceHealth(name, config.url, failureLevel),
      ),
    );

    return healthChecks;
  }

  async verifyRequiredServices(): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const nodeEnv = this.configService.get('NODE_ENV') || 'development';
    const isProduction = nodeEnv === 'production';

    this.loggerService.log(`${url} checking services in ${nodeEnv} mode`);

    if (isInProcessRedis(this.configService)) {
      // Single-process deployments (desktop, #2382) have no broker to reach and
      // need none — this gate is what makes Redis a hard boot dependency, so it
      // must not run when the in-process driver is selected. REDIS_URL is
      // ignored here rather than consulted: it carries a Joi default, so it is
      // always set and would re-arm the gate.
      this.loggerService.log(
        `${url} REDIS_DRIVER=in-process — skipping Redis health check`,
      );
    } else if (this.configService.get('REDIS_URL')) {
      const redisHealthy = await this.checkRedisHealth();
      if (!redisHealthy) {
        const message =
          'Redis is not available. Redis is required for all environments.';
        this.loggerService.error(message, url);
        throw new HttpException(message, HttpStatus.SERVICE_UNAVAILABLE);
      }
    } else {
      this.loggerService.warn(
        `${url} REDIS_URL not set — skipping Redis health check (offline/self-hosted mode)`,
      );
    }

    // Skip microservice health checks in development/localhost
    if (!isProduction) {
      this.loggerService.log(
        `${url} Skipping microservice health checks in ${nodeEnv} mode`,
      );
      return;
    }

    // In production, retry service health checks with exponential backoff
    const maxRetries = 5;
    const baseDelay = 2000; // 2 seconds

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      // A peer that is still starting is expected during a rollout; the last
      // attempt reports the outcome as one warning below.
      const healthChecks = await this.checkAllServices('warn');
      const unhealthyServices = healthChecks.filter(
        (service) => service.status === 'unhealthy',
      );

      if (unhealthyServices.length === 0) {
        this.loggerService.log('All required services are healthy');
        return;
      }

      const serviceNames = unhealthyServices.map((s) => s.name).join(', ');

      // Log detailed information about each unhealthy service
      unhealthyServices.forEach((service) => {
        this.loggerService.warn(
          `${url} Unhealthy service details: ${service.name} at ${service.url}`,
          {
            attempt,
            error: service.error,
            maxRetries,
            responseTime: service.responseTime,
          },
        );
      });

      if (attempt < maxRetries) {
        const delay = baseDelay * 2 ** (attempt - 1);
        this.loggerService.warn(
          `${url} services not ready (attempt ${attempt}/${maxRetries}): ${serviceNames}. Retrying in ${delay}ms...`,
        );
        await sleep(delay);
      } else {
        // Final attempt failed in production. Boot anyway (#3565): an ECS cold
        // start can leave a peer unregistered in Cloud Map for longer than the
        // retry budget, and killing the process only burns a task launch before
        // the identical retry succeeds. The peers stay marked degraded, each
        // one is resolved again on first real use, and readiness reports it.
        const message = `Required services are not available after ${maxRetries} attempts: ${serviceNames}. Continuing startup with these dependencies marked degraded.`;
        this.loggerService.warn(message, {
          caller: url,
          unhealthyServices: unhealthyServices.map((s) => ({
            error: s.error,
            name: s.name,
            responseTime: s.responseTime,
            url: s.url,
          })),
        });
        return;
      }
    }
  }

  async notifyWebhook(
    service: string,
    event: string,
    data: unknown,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const notificationsUrl = this.servicesConfig.get('notifications')?.url;

      if (!notificationsUrl) {
        this.loggerService.warn(
          `${url} notifications service URL not configured`,
        );
        return;
      }

      const health = await this.checkServiceHealth(
        'notifications',
        notificationsUrl,
      );

      if (health.status === 'unhealthy') {
        const nodeEnv = this.configService.get('NODE_ENV') || 'development';

        if (nodeEnv === 'production') {
          // Fail this request with a clear status — the peer is resolved per
          // call, so a later request can still succeed once it registers.
          throw new HttpException(
            'Notifications service is required but not available',
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        } else {
          this.loggerService.warn(
            `${url} notifications service unhealthy in development, skipping`,
          );
          return;
        }
      }

      const dataRecord =
        data && typeof data === 'object' && !Array.isArray(data)
          ? (data as Record<string, unknown>)
          : {};
      const metadata =
        dataRecord.metadata &&
        typeof dataRecord.metadata === 'object' &&
        !Array.isArray(dataRecord.metadata)
          ? (dataRecord.metadata as Record<string, unknown>)
          : {};
      const internalApiKey = this.configService
        .get('GENFEEDAI_API_KEY')
        ?.trim();
      const notification = {
        data,
        event,
        metadata: {
          timestamp: new Date().toISOString(),
          ...metadata,
        },
        service,
        status: 'received',
      };

      await firstValueFrom(
        this.httpService.post(
          `${notificationsUrl}/v1/webhooks/notify`,
          notification,
          {
            // The notifications service requires the internal service key.
            headers: internalApiKey
              ? { Authorization: `Bearer ${internalApiKey}` }
              : undefined,
            timeout: 5000,
          },
        ),
      );

      this.loggerService.log(`${url} notification sent successfully`, {
        event,
        service,
      });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed to send notification`, error);

      const nodeEnv = this.configService.get('NODE_ENV') || 'development';
      if (nodeEnv === 'production') {
        throw error;
      }
    }
  }

  async uploadToFilesService(fileData: {
    buffer: Buffer;
    filename: string;
    mimeType: string;
    metadata?: unknown;
  }): Promise<{ url: string; key: string }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const filesUrl = this.servicesConfig.get('files')?.url;

      if (!filesUrl) {
        throw new Error('Files service URL not configured');
      }

      const health = await this.checkServiceHealth('files', filesUrl);

      if (health.status === 'unhealthy') {
        const nodeEnv = this.configService.get('NODE_ENV') || 'development';

        if (nodeEnv === 'production') {
          throw new HttpException(
            'Files service is required but not available',
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        } else {
          this.loggerService.warn(
            `${url} files service unhealthy in development`,
          );
          throw new Error('Files service not available');
        }
      }

      const formData = new FormData();
      // Convert Buffer to Uint8Array for Blob compatibility
      const uint8Array = new Uint8Array(
        fileData.buffer.buffer,
        fileData.buffer.byteOffset,
        fileData.buffer.byteLength,
      );
      const blob = new Blob([uint8Array as unknown as BlobPart], {
        type: fileData.mimeType,
      });
      formData.append('file', blob, fileData.filename);

      if (fileData.metadata) {
        formData.append('metadata', JSON.stringify(fileData.metadata));
      }

      const response = await sendFilesRequest(
        () =>
          this.httpService.post(`${filesUrl}/v1/files/upload`, formData, {
            headers: {
              'Content-Type': 'multipart/form-data',
              ...filesServiceAuthHeaders((key) => this.configService.get(key)),
            },
            timeout: FILES_REQUEST_TIMEOUT_MS.UPLOAD,
          }),
        { logger: this.loggerService, operation: 'uploadFile' },
      );

      return response.data;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  async getHealthStatus(): Promise<{
    redis: boolean;
    services: ServiceHealth[];
    timestamp: string;
  }> {
    const [redisHealthy, services] = await Promise.all([
      this.checkRedisHealth(),
      this.checkAllServices(),
    ]);

    return {
      redis: redisHealthy,
      services,
      timestamp: new Date().toISOString(),
    };
  }

  async onModuleDestroy() {
    this.isDestroyed = true;
    this.stopDegradedRecheck();
    if (this.redisClient) {
      // Remove all event listeners to prevent memory leaks
      this.redisClient.removeAllListeners();
      this.redisClient.disconnect();
    }
  }
}
