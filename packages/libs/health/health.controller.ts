import { Public } from '@libs/decorators/public.decorator';
import { getAppVersion } from '@libs/health/app-version.util';
import {
  HEALTH_CONTRIBUTOR,
  type HealthContributor,
} from '@libs/health/health-contributor.interface';
import { RedisService } from '@libs/redis/redis.service';
import {
  Controller,
  Get,
  Inject,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';

interface HealthResponse {
  service: string;
  status: string;
  timestamp: string;
  version: string;
  memory?: NodeJS.MemoryUsage;
  uptime?: number;
  [key: string]: unknown;
}

// Outside checkers give up two seconds after connecting, so answer before that.
const DEPENDENCY_TIMEOUT_MS = 1_500;
// The route is public: callers share one round trip per window.
const DEPENDENCY_CACHE_MS = 10_000;

@Controller('health')
export class HealthController {
  private dependencyCheck?: { expiresAt: number; healthy: Promise<boolean> };

  constructor(
    @Optional()
    @Inject(HEALTH_CONTRIBUTOR)
    private readonly contributor?: HealthContributor,
    @Optional()
    private readonly redisService?: RedisService,
  ) {}

  /**
   * A Redis client that was connected and is now closed for good never
   * recovers, so every Redis command in this task fails until it restarts
   * (#11388). Answering 503 gets the task replaced. Only the terminal state
   * counts: a client still reconnecting is healthy, so a Redis outage does not
   * take every task down with it. Reads in-memory client state, no I/O.
   */
  private assertRedisConnectionOpen(): void {
    if (this.redisService?.hasClosedConnection()) {
      throw new ServiceUnavailableException('Redis connection closed');
    }
  }

  private async probeDependencies(): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.contributor?.checkDependencies?.() ?? true,
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), DEPENDENCY_TIMEOUT_MS);
        }),
      ]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private getServiceName(): string {
    return process.env.SERVICE_NAME ?? 'api';
  }

  private buildResponse(status: string): HealthResponse {
    return {
      service: this.getServiceName(),
      status,
      timestamp: new Date().toISOString(),
      version: getAppVersion(),
    };
  }

  @Public()
  @Get()
  check(): HealthResponse {
    this.assertRedisConnectionOpen();
    return this.buildResponse('ok');
  }

  @Get('detailed')
  async detailed(): Promise<HealthResponse> {
    const details = (await this.contributor?.getHealthDetails()) ?? {};

    return {
      ...this.buildResponse('ok'),
      memory: process.memoryUsage(),
      uptime: process.uptime(),
      ...details,
    };
  }

  /**
   * Readiness, including any peer dependency the service cannot currently
   * reach. A degraded peer still answers 200 on purpose (#3565): recycling a
   * task that is otherwise serving traffic turns a transient DNS gap into a
   * restart loop. The contributor hook is synchronous and reads cached state,
   * so this probe never issues its own network calls. It is public, so the
   * response carries the status and nothing that describes the deployment.
   */
  @Public()
  @Get('ready')
  ready(): HealthResponse {
    this.assertRedisConnectionOpen();
    const readiness = this.contributor?.getReadiness?.();

    if (!readiness) {
      return this.buildResponse('ready');
    }

    // Which peer is down (its internal URL and error) and which setting is
    // wrong are operator diagnostics. This route is unauthenticated, so it
    // reports the status only; `GET /health/detailed` carries the rest.
    return this.buildResponse(readiness.status);
  }

  /**
   * For outside uptime checks only: 503 when a data store does not answer. Never
   * point a load balancer or container probe here, or one outage recycles every
   * task.
   */
  @Public()
  @Get('dependencies')
  async dependencies(): Promise<HealthResponse> {
    const now = Date.now();
    if (!this.dependencyCheck || now >= this.dependencyCheck.expiresAt) {
      this.dependencyCheck = {
        expiresAt: now + DEPENDENCY_CACHE_MS,
        healthy: this.probeDependencies(),
      };
    }

    if (!(await this.dependencyCheck.healthy)) {
      throw new ServiceUnavailableException('Dependency unavailable');
    }

    return this.buildResponse('ok');
  }

  @Public()
  @Get('live')
  live(): HealthResponse {
    return this.buildResponse('alive');
  }
}
