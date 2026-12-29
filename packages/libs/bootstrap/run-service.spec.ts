import { LoggerService } from '@libs/logger/logger.service';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runService } from './run-service';

vi.mock('@nestjs/core', () => ({
  NestFactory: {
    create: vi.fn(),
  },
}));

@Module({})
class TestAppModule {}

class TestConfigService {
  get(_key: 'PORT'): number | string {
    return 3020;
  }
}

interface MockApp {
  enableShutdownHooks: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  getHttpAdapter: ReturnType<typeof vi.fn>;
  getHttpServer: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  listen: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  setGlobalPrefix: ReturnType<typeof vi.fn>;
  use: ReturnType<typeof vi.fn>;
}

describe('runService', () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const serverGet = vi.fn();
  let app: MockApp;
  let onSpy: ReturnType<typeof vi.spyOn>;
  let onceSpy: ReturnType<typeof vi.spyOn>;
  let signalHandlers: Array<{ event: string; handler: () => void }>;
  let exitSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();

    app = {
      enableShutdownHooks: vi.fn(),
      get: vi.fn((token: unknown) => {
        if (token === LoggerService) {
          return logger;
        }
        return new TestConfigService();
      }),
      getHttpAdapter: vi.fn(() => ({
        getInstance: () => ({ get: serverGet }),
      })),
      getHttpServer: vi.fn(() => ({
        close: (callback: () => void) => callback(),
        closeAllConnections: () => undefined,
      })),
      close: vi.fn().mockResolvedValue(undefined),
      listen: vi.fn().mockResolvedValue(undefined),
      set: vi.fn(),
      setGlobalPrefix: vi.fn(),
      use: vi.fn(),
    };
    vi.mocked(NestFactory.create).mockResolvedValue(
      app as unknown as Awaited<ReturnType<typeof NestFactory.create>>,
    );

    signalHandlers = [];
    const record = (event: string | symbol, handler: unknown) => {
      signalHandlers.push({
        event: String(event),
        handler: handler as () => void,
      });
      return process;
    };
    onSpy = vi.spyOn(process, 'on').mockImplementation(record) as ReturnType<
      typeof vi.spyOn
    >;
    onceSpy = vi
      .spyOn(process, 'once')
      .mockImplementation(record) as ReturnType<typeof vi.spyOn>;
    exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation(() => undefined as never) as ReturnType<
      typeof vi.spyOn
    >;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    onSpy.mockRestore();
    onceSpy.mockRestore();
    exitSpy.mockRestore();
  });

  it('boots the service shell and listens on the configured port', async () => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
    vi.stubEnv('TRUST_PROXY', '');

    await runService({
      configService: TestConfigService,
      module: TestAppModule,
      serviceName: 'images',
    });

    expect(NestFactory.create).toHaveBeenCalledWith(
      TestAppModule,
      expect.objectContaining({ abortOnError: false, logger: ['error'] }),
    );
    expect(app.set).toHaveBeenCalledWith('trust proxy', 1);
    expect(app.enableShutdownHooks).not.toHaveBeenCalled();
    expect(app.use).toHaveBeenCalledWith(expect.any(Function));
    expect(serverGet).toHaveBeenCalledWith('/', expect.any(Function));
    expect(app.setGlobalPrefix).toHaveBeenCalledWith('v1');
    expect(app.listen).toHaveBeenCalledWith(3020);
    expect(logger.debug).toHaveBeenCalledWith(
      'images service is running on port 3020',
    );
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it('honors custom shell options and global prefix', async () => {
    await runService({
      configService: TestConfigService,
      globalPrefix: 'v2',
      module: TestAppModule,
      serviceName: 'voices',
      shell: {
        redirectPaths: ['/', '/docs'],
        redirectTarget: '/v2/health',
      },
    });

    expect(serverGet).toHaveBeenCalledWith('/docs', expect.any(Function));
    expect(app.setGlobalPrefix).toHaveBeenCalledWith('v2');
  });

  it('finishes the Nest destroy hooks before exiting on SIGTERM', async () => {
    const events: string[] = [];
    let finishDestroyHooks: () => void = () => undefined;
    app.close.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          events.push('destroy hooks started');
          finishDestroyHooks = () => {
            events.push('destroy hooks done');
            resolve();
          };
        }),
    );
    exitSpy.mockImplementation((code: unknown) => {
      events.push(`exit ${code}`);
      return undefined as never;
    });

    await runService({
      configService: TestConfigService,
      module: TestAppModule,
      serviceName: 'discord',
    });
    for (const { event, handler } of signalHandlers) {
      if (event === 'SIGTERM') {
        handler();
      }
    }
    await vi.waitFor(() => expect(events).toContain('destroy hooks started'));
    finishDestroyHooks();

    await vi.waitFor(() =>
      expect(events).toEqual([
        'destroy hooks started',
        'destroy hooks done',
        'exit 0',
      ]),
    );
  });

  it('logs and exits when startup fails', async () => {
    const failure = new Error('port busy');
    app.listen.mockRejectedValue(failure);

    await runService({
      configService: TestConfigService,
      module: TestAppModule,
      serviceName: 'videos',
    });

    expect(logger.error).toHaveBeenCalledWith(
      'Failed to start videos service:',
      failure,
    );
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
