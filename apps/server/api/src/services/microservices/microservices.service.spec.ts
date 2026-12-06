import { FILES_REQUEST_TIMEOUT_MS } from '@api/services/files-microservice/client/files-request-retry.util';
import { MicroservicesService } from '@api/services/microservices/microservices.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { HttpException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { AxiosResponse } from 'axios';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Matches the repo-wide spec idiom for HttpService stubs. */
const httpResponse = (value: Partial<AxiosResponse>) =>
  of(value as AxiosResponse);

// Mock Redis client
vi.mock('ioredis', () => ({
  default: vi.fn(() => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    on: vi.fn(),
    ping: vi.fn(),
    removeAllListeners: vi.fn(),
  })),
}));

vi.mock('readline', () => ({
  createInterface: vi.fn(() => ({
    close: vi.fn(),
    question: vi.fn((_question, callback) => {
      callback('y'); // Mock user input
    }),
  })),
}));

describe('MicroservicesService', () => {
  let service: MicroservicesService;
  let httpService: HttpService;
  let configService: ConfigService;
  let loggerService: LoggerService;

  /**
   * `ConfigService.get` is generic over `keyof ApiEnvConfig`; the single cast
   * here keeps every call site plainly typed instead of repeating one per test.
   */
  const mockConfigGet = (impl: (key: string) => string | undefined): void => {
    vi.spyOn(configService, 'get').mockImplementation(
      impl as ConfigService['get'],
    );
  };

  beforeEach(async () => {
    const mockHttpService = {
      get: vi.fn(),
      post: vi.fn(),
    };

    const mockConfigService = {
      get: vi.fn((key: string, defaultValue?: string) => {
        const config: Record<string, string> = {
          GENFEEDAI_API_KEY: 'internal-key',
          GENFEEDAI_MICROSERVICES_FILES_URL: 'http://files.genfeed.ai',
          GENFEEDAI_MICROSERVICES_MCP_URL: 'http://mcp.genfeed.ai',
          GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL:
            'http://notifications.genfeed.ai',
          NODE_ENV: 'development',
          REDIS_URL: 'redis://localhost:6379',
        };
        return config[key] || defaultValue;
      }),
    };

    const mockLoggerService = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MicroservicesService,
        {
          provide: HttpService,
          useValue: mockHttpService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
      ],
    }).compile();

    service = module.get<MicroservicesService>(MicroservicesService);
    httpService = module.get<HttpService>(HttpService);
    configService = module.get<ConfigService>(ConfigService);
    loggerService = module.get<LoggerService>(LoggerService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('checkRedisHealth', () => {
    it('should return true when Redis is healthy', async () => {
      const mockRedisClient = {
        ping: vi.fn().mockResolvedValue('PONG'),
      };
      // Access private field via type casting
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      const result = await service.checkRedisHealth();

      expect(result).toBe(true);
      expect(mockRedisClient.ping).toHaveBeenCalled();
    });

    it('should return false when Redis is unhealthy', async () => {
      const mockRedisClient = {
        ping: vi.fn().mockRejectedValue(new Error('Connection failed')),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      const result = await service.checkRedisHealth();

      expect(result).toBe(false);
      expect(loggerService.error).toHaveBeenCalledWith(
        'Redis health check failed',
        expect.any(Error),
      );
    });
  });

  describe('checkServiceHealth', () => {
    it('should return healthy status for successful health check', async () => {
      const mockResponse = { status: 200 };
      vi.spyOn(httpService, 'get').mockReturnValue(httpResponse(mockResponse));

      const result = await service.checkServiceHealth(
        'files',
        'http://files.genfeed.ai',
      );

      expect(result).toEqual({
        name: 'files',
        responseTime: expect.any(Number),
        status: 'healthy',
        url: 'http://files.genfeed.ai',
      });

      expect(httpService.get).toHaveBeenCalledWith(
        'http://files.genfeed.ai/v1/health',
        expect.objectContaining({
          timeout: 5000,
          validateStatus: expect.any(Function),
        }),
      );
    });

    it('should return unhealthy status for failed health check', async () => {
      const error = new Error('Service unavailable');
      vi.spyOn(httpService, 'get').mockReturnValue(throwError(() => error));

      const result = await service.checkServiceHealth(
        'files',
        'http://files.genfeed.ai',
      );

      expect(result).toEqual({
        error: 'Service unavailable',
        name: 'files',
        responseTime: expect.any(Number),
        status: 'unhealthy',
        url: 'http://files.genfeed.ai',
      });
    });
  });

  describe('checkAllServices', () => {
    it('should check all configured services', async () => {
      // Initialize services first (normally done in onModuleInit)
      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      const mockResponse = { status: 200 };
      vi.spyOn(httpService, 'get').mockReturnValue(httpResponse(mockResponse));

      const result = await service.checkAllServices();

      expect(result).toHaveLength(3);
      const names = result.map((r) => r.name).sort();
      expect(names).toEqual(['files', 'mcp', 'notifications']);
    });
  });

  describe('verifyRequiredServices', () => {
    it('should pass verification when all services are healthy in development', async () => {
      const mockRedisClient = {
        ping: vi.fn().mockResolvedValue('PONG'),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      await expect(service.verifyRequiredServices()).resolves.not.toThrow();
      // In development mode, skips microservice health checks
      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('Skipping microservice health checks'),
      );
    });

    it('should throw exception when Redis is unhealthy', async () => {
      const mockRedisClient = {
        ping: vi.fn().mockRejectedValue(new Error('Connection failed')),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      await expect(service.verifyRequiredServices()).rejects.toThrow(
        HttpException,
      );
      expect(loggerService.error).toHaveBeenCalledWith(
        'Redis is not available. Redis is required for all environments.',
        expect.any(String),
      );
    });

    it('retries with exponential backoff before giving up on unhealthy peers', async () => {
      // verifyRequiredServices retries 5 times with exponential backoff
      // (2+4+8+16s = 30s). Use fake timers to avoid the actual delays.
      vi.useFakeTimers();

      const mockRedisClient = {
        ping: vi.fn().mockResolvedValue('PONG'),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      mockConfigGet((key) => {
        if (key === 'NODE_ENV') {
          return 'production';
        }
        return 'http://files.genfeed.ai';
      });

      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      const error = new Error('Service unavailable');
      const get = vi
        .spyOn(httpService, 'get')
        .mockReturnValue(throwError(() => error));

      const verifyPromise = service.verifyRequiredServices();
      // The retry budget is 2+4+8+16s; a degraded peer's own probe runs later.
      await vi.advanceTimersByTimeAsync(30_000);
      await verifyPromise;

      // 3 configured services x 5 attempts
      expect(get).toHaveBeenCalledTimes(15);

      vi.useRealTimers();
    });

    it('completes startup instead of throwing when peers are unhealthy in production', async () => {
      // #3565: a Cloud Map cold start can leave a peer unregistered for longer
      // than the retry budget. Boot must survive it — the dependency is
      // required at first use, not at boot.
      vi.useFakeTimers();

      const mockRedisClient = {
        ping: vi.fn().mockResolvedValue('PONG'),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      mockConfigGet((key) => {
        if (key === 'NODE_ENV') {
          return 'production';
        }
        return 'http://files.genfeed.ai';
      });

      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      const error = new Error('getaddrinfo ENOTFOUND files.genfeed.internal');
      vi.spyOn(httpService, 'get').mockReturnValue(throwError(() => error));

      const verifyPromise = service.verifyRequiredServices();
      // The retry budget is 2+4+8+16s; a degraded peer's own probe runs later.
      await vi.advanceTimersByTimeAsync(30_000);

      await expect(verifyPromise).resolves.toBeUndefined();
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('Continuing startup'),
        expect.any(Object),
      );
      // A peer that is still starting during a rollout is not a fault: every
      // attempt is a warning, so Sentry sees none of them.
      expect(loggerService.error).not.toHaveBeenCalled();
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('Unhealthy service details'),
        expect.any(Object),
      );

      vi.useRealTimers();
    });

    it('marks unreachable peers degraded so readiness can report them', async () => {
      vi.useFakeTimers();

      const mockRedisClient = {
        ping: vi.fn().mockResolvedValue('PONG'),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      mockConfigGet((key) => {
        if (key === 'NODE_ENV') {
          return 'production';
        }
        return 'http://files.genfeed.ai';
      });

      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      const error = new Error('getaddrinfo ENOTFOUND files.genfeed.internal');
      vi.spyOn(httpService, 'get').mockReturnValue(throwError(() => error));

      const verifyPromise = service.verifyRequiredServices();
      // The retry budget is 2+4+8+16s; a degraded peer's own probe runs later.
      await vi.advanceTimersByTimeAsync(30_000);
      await verifyPromise;

      const readiness = service.getReadiness();

      expect(readiness.status).toBe('degraded');
      expect(readiness.degradedDependencies?.map((d) => d.name).sort()).toEqual(
        ['files', 'mcp', 'notifications'],
      );
      expect(
        readiness.degradedDependencies?.find((d) => d.name === 'files'),
      ).toEqual({
        error: 'getaddrinfo ENOTFOUND files.genfeed.internal',
        name: 'files',
        since: expect.any(String),
        url: 'http://files.genfeed.ai',
      });

      vi.useRealTimers();
    });
  });

  describe('onModuleInit', () => {
    it('does not terminate the process when peers are unreachable at boot', async () => {
      const exitSpy = vi
        .spyOn(process, 'exit')
        .mockImplementation((() => undefined) as never);

      mockConfigGet((key) => {
        if (key === 'NODE_ENV') {
          return 'production';
        }
        if (key === 'REDIS_URL') {
          return undefined;
        }
        return 'http://files.genfeed.ai';
      });

      const error = new Error('getaddrinfo ENOTFOUND files.genfeed.internal');
      vi.spyOn(httpService, 'get').mockReturnValue(throwError(() => error));

      vi.useFakeTimers();
      const initPromise = service.onModuleInit();
      // The retry budget is 2+4+8+16s; a degraded peer's own probe runs later.
      await vi.advanceTimersByTimeAsync(30_000);
      await initPromise;
      vi.useRealTimers();

      expect(exitSpy).not.toHaveBeenCalled();
      expect(service.getReadiness().status).toBe('degraded');

      exitSpy.mockRestore();
    });

    it('still terminates the process when Redis is unavailable', async () => {
      // Redis stays a hard boot dependency — it is not a Cloud Map peer and a
      // process without it cannot serve anything.
      const exitSpy = vi
        .spyOn(process, 'exit')
        .mockImplementation((() => undefined) as never);

      mockConfigGet((key) => {
        if (key === 'NODE_ENV') {
          return 'production';
        }
        if (key === 'REDIS_URL') {
          return 'redis://localhost:6379';
        }
        return 'http://files.genfeed.ai';
      });
      vi.spyOn(service, 'checkRedisHealth').mockResolvedValue(false);

      await service.onModuleInit();

      expect(exitSpy).toHaveBeenCalledWith(1);

      exitSpy.mockRestore();
    });
  });

  describe('degraded dependency tracking', () => {
    it('reports ready before anything has failed', () => {
      expect(service.getReadiness()).toEqual({ status: 'ready' });
    });

    it('clears the degraded mark once the peer answers again', async () => {
      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      vi.spyOn(httpService, 'get').mockReturnValue(
        throwError(() => new Error('Service unavailable')),
      );
      await service.checkServiceHealth('files', 'http://files.genfeed.ai');

      expect(service.getReadiness().status).toBe('degraded');

      vi.spyOn(httpService, 'get').mockReturnValue(
        httpResponse({ status: 200 }),
      );
      await service.checkServiceHealth('files', 'http://files.genfeed.ai');

      expect(service.getReadiness()).toEqual({ status: 'ready' });
    });

    it('keeps the original since timestamp across consecutive failures', async () => {
      vi.spyOn(httpService, 'get').mockReturnValue(
        throwError(() => new Error('Service unavailable')),
      );

      vi.useFakeTimers().setSystemTime(new Date('2026-08-25T17:27:47.000Z'));
      await service.checkServiceHealth('files', 'http://files.genfeed.ai');

      vi.setSystemTime(new Date('2026-08-25T17:28:16.000Z'));
      await service.checkServiceHealth('files', 'http://files.genfeed.ai');
      vi.useRealTimers();

      expect(service.getReadiness().degradedDependencies?.[0].since).toBe(
        '2026-08-25T17:27:47.000Z',
      );
    });

    it('probes a degraded peer again on its own and clears the mark once it answers', async () => {
      vi.useFakeTimers();
      try {
        const get = vi
          .spyOn(httpService, 'get')
          .mockReturnValue(
            throwError(() => new Error('getaddrinfo ENOTFOUND')),
          );
        await service.checkServiceHealth('files', 'http://files.genfeed.ai');
        expect(service.getReadiness().status).toBe('degraded');

        // Still down: the mark stays and the peer is probed again.
        await vi.advanceTimersByTimeAsync(60_000);
        expect(get).toHaveBeenCalledTimes(2);
        expect(service.getReadiness().status).toBe('degraded');

        // Back up: the next probe clears the mark with no request needed.
        get.mockReturnValue(httpResponse({ status: 200 }));
        await vi.advanceTimersByTimeAsync(60_000);
        expect(service.getReadiness()).toEqual({ status: 'ready' });

        // Nothing is marked any more, so the timer has stopped.
        await vi.advanceTimersByTimeAsync(240_000);
        expect(get).toHaveBeenCalledTimes(3);
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not start a probe timer while no peer is degraded', async () => {
      vi.useFakeTimers();
      try {
        const get = vi
          .spyOn(httpService, 'get')
          .mockReturnValue(httpResponse({ status: 200 }));
        await service.checkServiceHealth('files', 'http://files.genfeed.ai');

        await vi.advanceTimersByTimeAsync(240_000);

        expect(get).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('stops the probe timer on module destroy', async () => {
      vi.useFakeTimers();
      try {
        const get = vi
          .spyOn(httpService, 'get')
          .mockReturnValue(
            throwError(() => new Error('getaddrinfo ENOTFOUND')),
          );
        await service.checkServiceHealth('files', 'http://files.genfeed.ai');

        await service.onModuleDestroy();
        await vi.advanceTimersByTimeAsync(240_000);

        expect(get).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not restart the probe timer when a probe fails after destroy', async () => {
      vi.useFakeTimers();
      try {
        const get = vi
          .spyOn(httpService, 'get')
          .mockReturnValue(
            throwError(() => new Error('getaddrinfo ENOTFOUND')),
          );

        await service.onModuleDestroy();
        await service.checkServiceHealth('files', 'http://files.genfeed.ai');

        expect(vi.getTimerCount()).toBe(0);
        await vi.advanceTimersByTimeAsync(240_000);
        expect(get).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('surfaces degraded dependencies through getHealthDetails', async () => {
      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      vi.spyOn(httpService, 'get').mockReturnValue(
        throwError(() => new Error('Service unavailable')),
      );

      const details = await service.getHealthDetails();

      expect(details.degradedDependencies).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'files' })]),
      );
      expect(details.services).toHaveLength(3);
    });
  });

  describe('notifyWebhook', () => {
    it('should send webhook notification successfully', async () => {
      const mockRedisClient = {
        ping: vi.fn().mockResolvedValue('PONG'),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      const mockResponse = { status: 200 };
      vi.spyOn(httpService, 'get').mockReturnValue(httpResponse(mockResponse));
      vi.spyOn(httpService, 'post').mockReturnValue(httpResponse(mockResponse));

      const notificationData = {
        data: { userId: '123' },
        event: 'user.created',
        service: 'api',
      };

      await service.notifyWebhook('api', 'user.created', notificationData);

      expect(httpService.post).toHaveBeenCalledWith(
        'http://notifications.genfeed.ai/v1/webhooks/notify',
        expect.objectContaining({
          data: notificationData,
          event: 'user.created',
          metadata: expect.objectContaining({
            timestamp: expect.any(String),
          }),
          service: 'api',
          status: 'received',
        }),
        expect.objectContaining({
          headers: { Authorization: 'Bearer internal-key' },
          timeout: 5000,
        }),
      );
    });

    it('should skip notification in development when service is unhealthy', async () => {
      const mockRedisClient = {
        ping: vi.fn().mockResolvedValue('PONG'),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      const error = new Error('Service unavailable');
      vi.spyOn(httpService, 'get').mockReturnValue(throwError(() => error));

      await service.notifyWebhook('api', 'user.created', {});

      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'notifications service unhealthy in development, skipping',
        ),
      );
    });

    it('should throw error in production when notifications service is unhealthy', async () => {
      const mockRedisClient = {
        ping: vi.fn().mockResolvedValue('PONG'),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      mockConfigGet((key) => {
        if (key === 'NODE_ENV') {
          return 'production';
        }
        return 'http://notifications.genfeed.ai';
      });

      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      const error = new Error('Service unavailable');
      vi.spyOn(httpService, 'get').mockReturnValue(throwError(() => error));

      await expect(
        service.notifyWebhook('api', 'user.created', {}),
      ).rejects.toThrow('Notifications service is required but not available');
    });
  });

  describe('uploadToFilesService', () => {
    it('should upload file to files service successfully', async () => {
      const mockRedisClient = {
        ping: vi.fn().mockResolvedValue('PONG'),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      const mockResponse = { status: 200 };
      vi.spyOn(httpService, 'get').mockReturnValue(httpResponse(mockResponse));
      vi.spyOn(httpService, 'post').mockReturnValue(
        httpResponse({
          data: { key: 'file123', url: 'https://example.com/file.jpg' },
        }),
      );

      const fileData = {
        buffer: Buffer.from('test file content'),
        filename: 'test.jpg',
        metadata: { userId: '123' },
        mimeType: 'image/jpeg',
      };

      const result = await service.uploadToFilesService(fileData);

      expect(result).toEqual({
        key: 'file123',
        url: 'https://example.com/file.jpg',
      });
      expect(httpService.post).toHaveBeenCalledWith(
        'http://files.genfeed.ai/v1/files/upload',
        expect.any(FormData),
        expect.objectContaining({
          headers: {
            'Content-Type': 'multipart/form-data',
            'x-api-key': 'internal-key',
          },
          timeout: FILES_REQUEST_TIMEOUT_MS.UPLOAD,
        }),
      );
    });

    it('should throw error when files service URL is not configured', async () => {
      vi.spyOn(configService, 'get').mockReturnValue(undefined);

      // Re-initialize with undefined URLs so servicesConfig has no files entry
      (
        service as unknown as {
          servicesConfig: Map<string, { url: string; required: boolean }>;
        }
      ).servicesConfig = new Map();

      const fileData = {
        buffer: Buffer.from('test file content'),
        filename: 'test.jpg',
        mimeType: 'image/jpeg',
      };

      await expect(service.uploadToFilesService(fileData)).rejects.toThrow(
        'Files service URL not configured',
      );
    });
  });

  describe('getHealthStatus', () => {
    it('should return comprehensive health status', async () => {
      const mockRedisClient = {
        ping: vi.fn().mockResolvedValue('PONG'),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      (
        service as unknown as {
          initializeServices: () => void;
        }
      ).initializeServices();

      const mockResponse = { status: 200 };
      vi.spyOn(httpService, 'get').mockReturnValue(httpResponse(mockResponse));

      const result = await service.getHealthStatus();

      expect(result).toEqual({
        redis: true,
        services: expect.arrayContaining([
          expect.objectContaining({ name: 'files' }),
          expect.objectContaining({ name: 'mcp' }),
          expect.objectContaining({ name: 'notifications' }),
        ]),
        timestamp: expect.any(String),
      });
    });
  });

  describe('onModuleDestroy', () => {
    it('should disconnect Redis client', async () => {
      const mockRedisClient = {
        disconnect: vi.fn(),
        removeAllListeners: vi.fn(),
      };
      (service as unknown as { redisClient: unknown }).redisClient =
        mockRedisClient;

      await service.onModuleDestroy();

      expect(mockRedisClient.removeAllListeners).toHaveBeenCalled();
      expect(mockRedisClient.disconnect).toHaveBeenCalled();
    });
  });
});
