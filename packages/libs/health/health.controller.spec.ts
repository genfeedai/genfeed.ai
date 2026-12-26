import { HealthController } from '@libs/health/health.controller';
import { HEALTH_CONTRIBUTOR } from '@libs/health/health-contributor.interface';
import { RedisService } from '@libs/redis/redis.service';
import { ServiceUnavailableException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';

describe('HealthController', () => {
  let controller: HealthController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('check', () => {
    it('should return health status without sensitive data', () => {
      const result = controller.check();

      expect(result).toHaveProperty('status', 'ok');
      expect(result).toHaveProperty('timestamp');
      expect(result).toHaveProperty('service');
      expect(result).toHaveProperty('version');
      expect(result).not.toHaveProperty('memory');
      expect(result).not.toHaveProperty('uptime');
    });

    it('should return different timestamps on multiple calls', () => {
      vi.useFakeTimers().setSystemTime(new Date('2024-01-01T00:00:00.000Z'));
      const result1 = controller.check();

      vi.setSystemTime(new Date('2024-01-01T00:00:00.001Z'));
      const result2 = controller.check();

      expect(result1.timestamp).not.toBe(result2.timestamp);
      expect(new Date(result2.timestamp).getTime()).toBeGreaterThan(
        new Date(result1.timestamp).getTime(),
      );
    });
  });

  describe('detailed', () => {
    it('should return health status with memory and uptime', async () => {
      const result = await controller.detailed();

      expect(result).toHaveProperty('status', 'ok');
      expect(result).toHaveProperty('timestamp');
      expect(result).toHaveProperty('service');
      expect(result).toHaveProperty('uptime');
      expect(result).toHaveProperty('memory');

      expect(typeof result.uptime).toBe('number');
      expect(result.uptime).toBeGreaterThanOrEqual(0);

      expect(typeof result.memory).toBe('object');
      expect(result.memory).toHaveProperty('rss');
      expect(result.memory).toHaveProperty('heapTotal');
      expect(result.memory).toHaveProperty('heapUsed');
      expect(result.memory).toHaveProperty('external');
      expect(result.memory).toHaveProperty('arrayBuffers');
    });

    it('should return increasing uptime values', async () => {
      const result1 = await controller.detailed();

      const start = Date.now();
      while (Date.now() - start < 10) {
        // Busy wait
      }

      const result2 = await controller.detailed();

      expect(result2.uptime).toBeGreaterThanOrEqual(result1.uptime as number);
    });

    it('should return memory usage information', async () => {
      const result = await controller.detailed();

      expect(result.memory).toBeDefined();
      expect(typeof result.memory).toBe('object');
      expect(typeof result.memory?.rss).toBe('number');
      expect(typeof result.memory?.heapTotal).toBe('number');
      expect(typeof result.memory?.heapUsed).toBe('number');
    });
  });

  describe('contributor', () => {
    it('merges contributor details into detailed() only', async () => {
      const moduleWithContributor: TestingModule =
        await Test.createTestingModule({
          controllers: [HealthController],
          providers: [
            {
              provide: HEALTH_CONTRIBUTOR,
              useValue: {
                getHealthDetails: () => ({ activeBots: 3 }),
              },
            },
          ],
        }).compile();

      const withContributor =
        moduleWithContributor.get<HealthController>(HealthController);

      const detailed = await withContributor.detailed();
      expect(detailed).toHaveProperty('activeBots', 3);

      expect(withContributor.check()).not.toHaveProperty('activeBots');
    });

    it('awaits async contributor details', async () => {
      const moduleWithAsync: TestingModule = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          {
            provide: HEALTH_CONTRIBUTOR,
            useValue: {
              getHealthDetails: async () => ({
                jobs: { active: 1, queued: 2 },
              }),
            },
          },
        ],
      }).compile();

      const withAsync = moduleWithAsync.get<HealthController>(HealthController);

      const detailed = await withAsync.detailed();
      expect(detailed.jobs).toEqual({ active: 1, queued: 2 });
    });

    it('does not throw when no contributor is bound', async () => {
      const detailed = await controller.detailed();
      expect(detailed).toHaveProperty('status', 'ok');
      expect(detailed).not.toHaveProperty('activeBots');
    });
  });

  describe('ready', () => {
    it('should return ready status', () => {
      const result = controller.ready();
      expect(result).toHaveProperty('status', 'ready');
    });

    it('reports ready when a contributor exposes no degraded dependency', async () => {
      const moduleRef: TestingModule = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          {
            provide: HEALTH_CONTRIBUTOR,
            useValue: {
              getHealthDetails: () => ({}),
              getReadiness: () => ({ status: 'ready' }),
            },
          },
        ],
      }).compile();

      const result = moduleRef.get<HealthController>(HealthController).ready();

      expect(result).toHaveProperty('status', 'ready');
      expect(result).not.toHaveProperty('degradedDependencies');
    });

    it('reports degraded status without naming the dependency or its URL', async () => {
      const degradedDependencies = [
        {
          error: 'getaddrinfo ENOTFOUND files.genfeed.internal',
          name: 'files',
          since: '2026-08-25T17:27:47.000Z',
          url: 'http://files.genfeed.internal',
        },
      ];

      const moduleRef: TestingModule = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          {
            provide: HEALTH_CONTRIBUTOR,
            useValue: {
              getHealthDetails: () => ({}),
              getReadiness: () => ({
                degradedDependencies,
                status: 'degraded',
              }),
            },
          },
        ],
      }).compile();

      const result = moduleRef.get<HealthController>(HealthController).ready();

      expect(result).toHaveProperty('status', 'degraded');
      expect(result).not.toHaveProperty('degradedDependencies');
      expect(JSON.stringify(result)).not.toContain('files.genfeed.internal');
    });

    it('does not name unusable configuration in the public readiness response', async () => {
      const configurationIssues = [
        {
          message: 'Missing or placeholder OpenRouter key.',
          variable: 'OPENROUTER_API_KEY',
        },
      ];

      const moduleRef: TestingModule = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          {
            provide: HEALTH_CONTRIBUTOR,
            useValue: {
              getHealthDetails: () => ({}),
              getReadiness: () => ({
                configurationIssues,
                status: 'degraded',
              }),
            },
          },
        ],
      }).compile();

      const result = moduleRef.get<HealthController>(HealthController).ready();

      expect(result).toHaveProperty('status', 'degraded');
      expect(result).not.toHaveProperty('configurationIssues');
      expect(JSON.stringify(result)).not.toContain('OPENROUTER_API_KEY');
    });

    it('keeps degraded dependencies and configuration issues on detailed()', async () => {
      const details = {
        configurationIssues: [
          { message: 'placeholder', variable: 'BETTER_AUTH_SECRET' },
        ],
        degradedDependencies: [
          { name: 'files', since: '2026-08-25T17:27:47.000Z', url: 'http://x' },
        ],
      };
      const moduleRef: TestingModule = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          {
            provide: HEALTH_CONTRIBUTOR,
            useValue: { getHealthDetails: () => details },
          },
        ],
      }).compile();

      const detailed = await moduleRef
        .get<HealthController>(HealthController)
        .detailed();

      expect(detailed.configurationIssues).toEqual(details.configurationIssues);
      expect(detailed.degradedDependencies).toEqual(
        details.degradedDependencies,
      );
    });

    it('stays ready when the contributor omits the readiness hook', async () => {
      const moduleRef: TestingModule = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          {
            provide: HEALTH_CONTRIBUTOR,
            useValue: { getHealthDetails: () => ({ activeBots: 3 }) },
          },
        ],
      }).compile();

      expect(
        moduleRef.get<HealthController>(HealthController).ready(),
      ).toHaveProperty('status', 'ready');
    });
  });

  describe('dependencies', () => {
    const buildController = async (
      checkDependencies: () => Promise<boolean>,
    ): Promise<HealthController> => {
      const module = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          {
            provide: HEALTH_CONTRIBUTOR,
            useValue: { checkDependencies, getHealthDetails: () => ({}) },
          },
        ],
      }).compile();

      return module.get(HealthController);
    };

    it('answers ok when the data stores respond', async () => {
      const healthy = await buildController(async () => true);

      await expect(healthy.dependencies()).resolves.toHaveProperty(
        'status',
        'ok',
      );
    });

    it.each([
      ['reports a data store down', async () => false],
      [
        'fails',
        async () => {
          throw new Error('connection refused');
        },
      ],
    ])('answers 503 when the check %s', async (_case, check) => {
      const down = await buildController(check);

      await expect(down.dependencies()).rejects.toThrow(
        ServiceUnavailableException,
      );
    });

    it('answers 503 when a data store hangs', async () => {
      vi.useFakeTimers();
      const hung = await buildController(() => new Promise<boolean>(() => {}));

      const rejected = expect(hung.dependencies()).rejects.toThrow(
        ServiceUnavailableException,
      );
      await vi.advanceTimersByTimeAsync(1_500);

      await rejected;
    });

    it('sees an outage once the cached result expires', async () => {
      vi.useFakeTimers();
      let isHealthy = true;
      const store = await buildController(async () => isHealthy);
      await store.dependencies();
      isHealthy = false;

      await expect(store.dependencies()).resolves.toBeDefined();
      await vi.advanceTimersByTimeAsync(10_000);

      await expect(store.dependencies()).rejects.toThrow(
        ServiceUnavailableException,
      );
    });
  });

  describe('live', () => {
    it('should return alive status', () => {
      const result = controller.live();
      expect(result).toHaveProperty('status', 'alive');
    });
  });

  describe('Redis connection', () => {
    const buildController = async (
      hasClosedConnection: boolean,
    ): Promise<HealthController> => {
      const module = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          {
            provide: RedisService,
            useValue: { hasClosedConnection: () => hasClosedConnection },
          },
        ],
      }).compile();

      return module.get(HealthController);
    };

    it('answers 503 on /health and /health/ready once a Redis client is closed for good', async () => {
      const closed = await buildController(true);

      expect(() => closed.check()).toThrow(ServiceUnavailableException);
      expect(() => closed.ready()).toThrow(ServiceUnavailableException);
    });

    it('stays healthy while Redis is connected or only reconnecting', async () => {
      const open = await buildController(false);

      expect(open.check()).toHaveProperty('status', 'ok');
      expect(open.ready()).toHaveProperty('status', 'ready');
    });
  });
});
