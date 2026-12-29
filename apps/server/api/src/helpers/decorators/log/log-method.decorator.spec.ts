import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  LogDebug,
  LogErrors,
  LogMethod,
  LogPerformance,
  LogVerbose,
} from '@api/helpers/decorators/log/log-method.decorator';
import {
  BadRequestException,
  Get,
  HttpException,
  InternalServerErrorException,
  RequestMethod,
} from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

type Line = [level: string, message: string, data: Record<string, unknown>];

/** A logger that keeps its lines, oldest first. */
function createLog() {
  const lines: Line[] = [];
  const write =
    (level: string) => (message: string, data: Record<string, unknown>) => {
      lines.push([level, message, data]);
    };
  return {
    lines,
    logger: {
      debug: write('debug'),
      error: write('error'),
      log: write('log'),
      verbose: write('verbose'),
      warn: write('warn'),
    },
  };
}

/** Runs a decorated method that adds two numbers, or fails, in 25 ms. */
async function run(decorator: MethodDecorator, failure?: unknown) {
  const { lines, logger } = createLog();
  class Calculator {
    logger = logger;

    @decorator
    async add(a: number, b: number) {
      await Promise.resolve();
      vi.setSystemTime(Date.now() + 25);
      if (failure) throw failure;
      return a + b;
    }
  }
  const outcome = await new Calculator()
    .add(3, 4)
    .catch((error: unknown) => ({ error }));
  return { lines, outcome };
}

const WHERE = { operation: 'add', service: 'Calculator' };
const started = (level: string, extra = {}): Line => [
  level,
  'Calculator.add started',
  { ...WHERE, ...extra },
];
const completed = (level: string, extra = {}): Line => [
  level,
  'Calculator.add completed',
  { ...WHERE, executionTime: '25ms', ...extra },
];
const failed = (level: string, error: unknown, extra = {}): Line => [
  level,
  'Calculator.add failed',
  { ...WHERE, error, executionTime: '25ms', ...extra },
];

describe('logging of methods', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each<[string, () => MethodDecorator, Line[]]>([
    ['LogMethod', () => LogMethod(), [started('log'), completed('log')]],
    [
      'LogMethod with arguments',
      () => LogMethod({ logArgs: true }),
      [started('log', { args: [3, 4] }), completed('log')],
    ],
    [
      'LogMethod with the result',
      () => LogMethod({ logResult: true }),
      [started('log'), completed('log', { result: 7 })],
    ],
    [
      'LogMethod without the start',
      () => LogMethod({ logStart: false }),
      [completed('log')],
    ],
    [
      'LogMethod without the end',
      () => LogMethod({ logEnd: false }),
      [started('log')],
    ],
    ['LogDebug', LogDebug, [started('debug'), completed('debug')]],
    [
      'LogVerbose',
      LogVerbose,
      [
        started('verbose', { args: [3, 4] }),
        completed('verbose', { result: 7 }),
      ],
    ],
    ['LogErrors', LogErrors, []],
    ['LogPerformance', LogPerformance, [completed('debug')]],
  ])(
    '%s writes its lines and returns the result',
    async (_name, decorator, expected) => {
      await expect(run(decorator())).resolves.toEqual({
        lines: expected,
        outcome: 7,
      });
    },
  );

  it('writes no arguments or result when there are none', async () => {
    const { lines, logger } = createLog();
    class Calculator {
      logger = logger;

      @LogMethod({ logArgs: true, logResult: true })
      async add(): Promise<undefined> {
        await Promise.resolve();
      }
    }

    await expect(new Calculator().add()).resolves.toBeUndefined();

    expect(lines.map(([, , data]) => Object.keys(data))).toEqual([
      ['operation', 'service'],
      ['operation', 'service', 'executionTime'],
    ]);
  });

  describe('that fail', () => {
    it.each<[string, unknown, string]>([
      ['a 404', new NotFoundException('Article'), 'warn'],
      ['a 400', new BadRequestException('Bad input'), 'warn'],
      ['a 500', new InternalServerErrorException(), 'error'],
      ['a 502', new HttpException('Upstream', 502), 'error'],
      ['a plain error', new Error('boom'), 'error'],
    ])('passes %s on and writes it as %s', async (_name, error, level) => {
      const { message, name, stack } = error as Error;

      const { lines, outcome } = await run(LogMethod(), error);

      expect(outcome).toEqual({ error });
      expect((outcome as { error: unknown }).error).toBe(error);
      expect(lines).toEqual([
        started('log'),
        failed(level, { message, name, stack }),
      ]);
    });

    it('writes what was thrown when it is no error', async () => {
      await expect(run(LogMethod(), 'stop')).resolves.toMatchObject({
        lines: [started('log'), failed('error', 'stop')],
        outcome: { error: 'stop' },
      });
    });

    it('writes the arguments with LogErrors', async () => {
      const { lines } = await run(LogErrors(), 'stop');

      expect(lines).toEqual([failed('error', 'stop', { args: [3, 4] })]);
    });

    it('writes nothing when failures are switched off', async () => {
      await expect(
        run(LogMethod({ logError: false }), 'stop'),
      ).resolves.toEqual({
        lines: [started('log')],
        outcome: { error: 'stop' },
      });
    });
  });

  describe('in production', () => {
    beforeEach(() => {
      vi.stubEnv('NODE_ENV', 'production');
    });

    it('is left to failures', async () => {
      await expect(run(LogMethod())).resolves.toEqual({
        lines: [],
        outcome: 7,
      });
      expect((await run(LogMethod(), 'stop')).lines).toEqual([
        failed('error', 'stop'),
      ]);
    });

    it('still writes what a method asks for', async () => {
      const { lines } = await run(LogPerformance());

      expect(lines).toEqual([completed('debug')]);
    });
  });

  it('finds the logger under its other name', async () => {
    const { lines, logger } = createLog();
    class Service {
      loggerService = logger;

      @LogMethod()
      async work() {
        await Promise.resolve();
      }
    }

    await new Service().work();

    expect(lines.map(([, message]) => message)).toEqual([
      'Service.work started',
      'Service.work completed',
    ]);
  });

  it('runs a method of a class without a logger', async () => {
    class Service {
      private readonly factor = 2;

      @LogMethod()
      async double(value: number) {
        await Promise.resolve();
        return value * this.factor;
      }
    }

    await expect(new Service().double(5)).resolves.toBe(10);
  });

  it('keeps the name and the route of a controller method', () => {
    class Controller {
      @LogMethod()
      @Get('status')
      async status() {
        await Promise.resolve();
      }
    }
    const { status } = Controller.prototype;

    expect(status.name).toBe('status');
    expect(Reflect.getMetadata(PATH_METADATA, status)).toBe('status');
    expect(Reflect.getMetadata(METHOD_METADATA, status)).toBe(
      RequestMethod.GET,
    );
  });

  it('refuses to decorate something that is no method', () => {
    expect(() =>
      LogMethod()({}, 'value', { value: 1 } as PropertyDescriptor),
    ).toThrow('LogMethod can only decorate methods');
  });
});
