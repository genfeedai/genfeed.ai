import { ConfigService } from '@files/config/config.service';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { UnreadableMediaException } from '@files/helpers/exceptions/unreadable-media.exception';
import { SecurityUtil } from '@files/helpers/utils/security/security.util';
import { BinaryValidationService } from '@files/services/ffmpeg/config/binary-validation.service';
import {
  MEDIA_KILL_GRACE_MS,
  MEDIA_MAX_DURATION_MS,
  MEDIA_STALL_TIMEOUT_MS,
} from '@files/services/ffmpeg/helpers/media-process.helper';
import {
  FFmpegCoreService,
  FifoSemaphore,
} from '@files/services/ffmpeg/services/ffmpeg-core.service';
import { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

vi.mock('node:child_process', () => ({
  spawn: vi.fn(),
}));

vi.mock('node:fs', () => ({
  existsSync: vi.fn().mockReturnValue(true),
  mkdirSync: vi.fn(),
  promises: {
    mkdir: vi.fn().mockResolvedValue(undefined),
    unlink: vi.fn().mockResolvedValue(undefined),
  },
}));

import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, promises as fsp } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

describe('FFmpegCoreService', () => {
  let service: FFmpegCoreService;
  let binaryValidationService: {
    getBinaryPaths: ReturnType<typeof vi.fn>;
    validateBinaries: ReturnType<typeof vi.fn>;
  };
  let logger: {
    debug: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };

  const makeMockProcess = (
    exitCode: number,
    stdoutData = '',
    stderrData = '',
  ) => {
    const proc = {
      on: vi.fn(),
      stderr: { on: vi.fn() },
      stdout: { on: vi.fn() },
    };

    proc.stderr.on.mockImplementation(
      (event: string, cb: (d: Buffer) => void) => {
        if (event === 'data') cb(Buffer.from(stderrData));
      },
    );

    proc.stdout.on.mockImplementation(
      (event: string, cb: (d: Buffer) => void) => {
        if (event === 'data') cb(Buffer.from(stdoutData));
      },
    );

    proc.on.mockImplementation((event: string, cb: (code?: number) => void) => {
      if (event === 'close') setImmediate(() => cb(exitCode));
    });

    return proc;
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FFmpegCoreService,
        {
          provide: BinaryValidationService,
          useValue: {
            getBinaryPaths: vi.fn().mockReturnValue({
              ffmpegPath: '/usr/bin/ffmpeg',
              ffprobePath: '/usr/bin/ffprobe',
            }),
            validateBinaries: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: { get: vi.fn().mockReturnValue(undefined) },
        },
      ],
    }).compile();

    service = module.get(FFmpegCoreService);
    binaryValidationService = module.get(BinaryValidationService);
    logger = module.get(LoggerService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('onModuleInit', () => {
    it('validates binaries during initialization', async () => {
      await service.onModuleInit();
      expect(binaryValidationService.validateBinaries).toHaveBeenCalledTimes(1);
    });
  });

  describe('executeFFmpeg', () => {
    it('resolves when ffmpeg exits with code 0', async () => {
      (spawn as ReturnType<typeof vi.fn>).mockReturnValue(makeMockProcess(0));
      await expect(
        service.executeFFmpeg(['-version']),
      ).resolves.toBeUndefined();
    });

    it('rejects when ffmpeg exits with non-zero code', async () => {
      (spawn as ReturnType<typeof vi.fn>).mockReturnValue(
        makeMockProcess(1, '', 'Invalid argument'),
      );
      await expect(service.executeFFmpeg(['-i', 'bad.mp4'])).rejects.toThrow(
        'FFmpeg exited with code 1',
      );
    });

    it('calls spawn with the correct ffmpeg binary path', async () => {
      (spawn as ReturnType<typeof vi.fn>).mockReturnValue(makeMockProcess(0));
      await service.executeFFmpeg(['-version']);
      expect(spawn).toHaveBeenCalledWith(
        '/usr/bin/ffmpeg',
        ['-progress', 'pipe:3', '-version'],
        { stdio: ['pipe', 'pipe', 'pipe', 'pipe'] },
      );
    });
  });

  describe('input hardening', () => {
    let directory: string;

    beforeEach(async () => {
      directory = await mkdtemp(path.join(tmpdir(), 'ffmpeg-core-'));
    });

    afterEach(async () => {
      await rm(directory, { force: true, recursive: true });
    });

    it('limits a local input to the file protocol', async () => {
      const input = path.join(directory, 'in.mp4');
      await writeFile(input, Buffer.from('....ftypisom'));
      (spawn as ReturnType<typeof vi.fn>).mockReturnValue(makeMockProcess(0));

      await service.executeFFmpeg(['-i', input, 'out.mp4']);

      expect((spawn as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]).toEqual([
        '-progress',
        'pipe:3',
        '-protocol_whitelist',
        'file',
        '-i',
        input,
        'out.mp4',
      ]);
    });

    it('does not start ffmpeg for a playlist saved as a media file', async () => {
      const input = path.join(directory, 'in.mp4');
      await writeFile(
        input,
        '#EXTM3U\n#EXTINF:1,\nhttp://example.invalid/a.ts\n',
      );

      await expect(
        service.executeFFmpeg(['-i', input, 'out.mp4']),
      ).rejects.toThrow('playlist or manifest');
      expect(spawn).not.toHaveBeenCalled();
    });

    it('applies the same checks to captured runs', async () => {
      const input = path.join(directory, 'in.mp4');
      await writeFile(input, 'ffconcat version 1.0\nfile /etc/hostname\n');

      await expect(
        service.executeFFmpegCapture(['-i', input, '-f', 'null', '-']),
      ).rejects.toThrow('playlist or manifest');
      expect(spawn).not.toHaveBeenCalled();
    });

    it('reports a file ffprobe cannot read as unreadable media', async () => {
      vi.spyOn(SecurityUtil, 'validateFileExists').mockResolvedValue(undefined);
      vi.spyOn(SecurityUtil, 'validateFileSize').mockResolvedValue(undefined);
      const media = path.join(directory, 'broken.mp4');
      await writeFile(media, Buffer.from('....ftypisom'));
      (spawn as ReturnType<typeof vi.fn>).mockReturnValue(
        makeMockProcess(1, '', 'moov atom not found'),
      );

      await expect(service.probe(media)).rejects.toBeInstanceOf(
        UnreadableMediaException,
      );
    });

    it('limits ffprobe to the file protocol and refuses a playlist', async () => {
      const playlist = path.join(directory, 'list.mp4');
      await writeFile(playlist, '#EXTM3U\n');
      vi.spyOn(SecurityUtil, 'validateFileExists').mockResolvedValue(undefined);
      vi.spyOn(SecurityUtil, 'validateFileSize').mockResolvedValue(undefined);
      const media = path.join(directory, 'ok.mp4');
      await writeFile(media, Buffer.from('....ftypisom'));
      (spawn as ReturnType<typeof vi.fn>).mockReturnValue(
        makeMockProcess(0, '{"format":{},"streams":[]}'),
      );

      await expect(service.probe(playlist)).rejects.toThrow(
        'playlist or manifest',
      );
      expect(spawn).not.toHaveBeenCalled();

      await service.probe(media);
      expect(spawn).toHaveBeenCalledWith(
        '/usr/bin/ffprobe',
        expect.arrayContaining(['-protocol_whitelist', 'file']),
      );
    });
  });

  describe('executeFFmpegCapture', () => {
    it('returns stderr even when ffmpeg exits non-zero', async () => {
      (spawn as ReturnType<typeof vi.fn>).mockReturnValue(
        makeMockProcess(1, '', 'black_start:1.0 black_end:2.0'),
      );
      await expect(
        service.executeFFmpegCapture(['-i', 'in.mp4']),
      ).resolves.toEqual({
        code: 1,
        stderr: 'black_start:1.0 black_end:2.0',
        stdout: '',
      });
    });
  });

  describe('getTempPath', () => {
    it('returns a path containing the type', () => {
      const result = service.getTempPath('video');
      expect(result).toContain('video');
    });

    it('includes ingredientId in path when provided', () => {
      const result = service.getTempPath('audio', 'ingredient-123');
      expect(result).toContain('ingredient-123');
    });

    it('returns a string path', () => {
      const result = service.getTempPath('image');
      expect(typeof result).toBe('string');
    });

    it.each(['../video', 'nested/video', '/absolute'])(
      'rejects traversal-shaped type %s',
      (type) => {
        expect(() => service.getTempPath(type)).toThrow(BadRequestException);
      },
    );

    it('accepts a legitimate nested temp directory under the fixed root', () => {
      expect(service.getTempPath('audio', 'ingredient-123')).toBe(
        path.join(FILES_TMP_ROOT, 'audio', 'ingredient-123'),
      );
    });
  });

  describe('cleanupTempFiles', () => {
    it('calls unlink for each existing file', async () => {
      (existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
      await service.cleanupTempFiles(
        path.join(FILES_TMP_ROOT, 'a.mp4'),
        path.join(FILES_TMP_ROOT, 'nested', 'b.mp4'),
      );
      expect(fsp.unlink).toHaveBeenCalledTimes(2);
    });

    it('skips unlink when file does not exist', async () => {
      (existsSync as ReturnType<typeof vi.fn>).mockReturnValue(false);
      await service.cleanupTempFiles(path.join(FILES_TMP_ROOT, 'missing.mp4'));
      expect(fsp.unlink).not.toHaveBeenCalled();
    });

    it('logs a warning on unlink failure', async () => {
      (existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
      (fsp.unlink as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        new Error('EPERM'),
      );
      await service.cleanupTempFiles(path.join(FILES_TMP_ROOT, 'locked.mp4'));
      expect(logger.error).toHaveBeenCalled();
    });

    it('skips a traversal attempt and continues with an in-root sibling', async () => {
      (existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);

      await service.cleanupTempFiles(
        path.join(FILES_TMP_ROOT, '..', 'escaped.mp4'),
        path.join(FILES_TMP_ROOT, 'safe.mp4'),
      );

      expect(fsp.unlink).toHaveBeenCalledOnce();
      expect(fsp.unlink).toHaveBeenCalledWith(
        path.join(FILES_TMP_ROOT, 'safe.mp4'),
      );
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('ensureOutputDir', () => {
    it('creates directory for the output path', async () => {
      await service.ensureOutputDir('/tmp/output/video.mp4');
      expect(fsp.mkdir).toHaveBeenCalledWith(
        path.dirname('/tmp/output/video.mp4'),
        { recursive: true },
      );
    });
  });

  describe('executeFFmpeg concurrency cap (FFMPEG_MAX_CONCURRENCY)', () => {
    type ProcessControl = {
      close: (code: number) => void;
      error: (err: Error) => void;
    };

    const buildService = async (
      maxConcurrency?: string,
    ): Promise<FFmpegCoreService> => {
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          FFmpegCoreService,
          {
            provide: BinaryValidationService,
            useValue: {
              getBinaryPaths: vi.fn().mockReturnValue({
                ffmpegPath: '/usr/bin/ffmpeg',
                ffprobePath: '/usr/bin/ffprobe',
              }),
              validateBinaries: vi.fn().mockResolvedValue(undefined),
            },
          },
          {
            provide: LoggerService,
            useValue: {
              debug: vi.fn(),
              error: vi.fn(),
              log: vi.fn(),
              warn: vi.fn(),
            },
          },
          {
            provide: ConfigService,
            useValue: {
              get: vi.fn((key: string) =>
                key === 'FFMPEG_MAX_CONCURRENCY' ? maxConcurrency : undefined,
              ),
            },
          },
        ],
      }).compile();

      return module.get(FFmpegCoreService);
    };

    // Builds a spawn() stand-in whose 'close'/'error' handlers are only
    // fired when the test explicitly invokes the returned control, so
    // in-flight process count can be observed deterministically.
    const makeControllableProcess = (): {
      proc: {
        on: ReturnType<typeof vi.fn>;
        stderr: { on: ReturnType<typeof vi.fn> };
        stdout: { on: ReturnType<typeof vi.fn> };
      };
      control: ProcessControl;
    } => {
      let closeHandler: ((code: number) => void) | undefined;
      let errorHandler: ((err: Error) => void) | undefined;

      const proc = {
        on: vi.fn((event: string, cb: (arg?: number | Error) => void) => {
          if (event === 'close') closeHandler = cb as (code: number) => void;
          if (event === 'error') errorHandler = cb as (err: Error) => void;
        }),
        stderr: { on: vi.fn() },
        stdout: { on: vi.fn() },
      };

      return {
        control: {
          close: (code: number) => closeHandler?.(code),
          error: (err: Error) => errorHandler?.(err),
        },
        proc,
      };
    };

    const flushMicrotasks = async (): Promise<void> => {
      for (let i = 0; i < 5; i += 1) {
        await Promise.resolve();
      }
    };

    it('never spawns more than K ffmpeg processes at once and drains the queue FIFO', async () => {
      const K = 2;
      const service = await buildService(String(K));
      const activated: ProcessControl[] = [];
      const spawnOrder: string[] = [];
      let activeProcesses = 0;
      let maxActiveProcesses = 0;
      let spawnCount = 0;

      (spawn as ReturnType<typeof vi.fn>).mockImplementation(
        (_binary: string, args: string[]) => {
          spawnCount += 1;
          spawnOrder.push(args.at(-1) ?? '');
          activeProcesses += 1;
          maxActiveProcesses = Math.max(maxActiveProcesses, activeProcesses);
          const { proc, control } = makeControllableProcess();
          activated.push({
            close: (code: number) => {
              activeProcesses -= 1;
              control.close(code);
            },
            error: (error: Error) => {
              activeProcesses -= 1;
              control.error(error);
            },
          });
          return proc;
        },
      );

      const results = Array.from({ length: 6 }, (_, i) =>
        service.executeFFmpeg([`-task-${i}`]).catch((error: Error) => error),
      );

      await flushMicrotasks();
      expect(spawnCount).toBe(K);
      expect(spawnOrder).toEqual(['-task-0', '-task-1']);

      // Completing the first (FIFO) in-flight process must release exactly
      // one slot to the third queued task, never more than K at once.
      activated[0].close(0);
      await flushMicrotasks();
      expect(spawnCount).toBe(K + 1);
      expect(spawnOrder).toEqual(['-task-0', '-task-1', '-task-2']);

      // A failing process must still release its slot (finally-path).
      activated[1].close(1);
      await flushMicrotasks();
      expect(spawnCount).toBe(K + 2);
      expect(spawnOrder).toEqual(['-task-0', '-task-1', '-task-2', '-task-3']);

      activated[2].close(0);
      await flushMicrotasks();
      expect(spawnCount).toBe(K + 3);

      activated[3].close(0);
      await flushMicrotasks();
      expect(spawnCount).toBe(6);

      activated[4].close(0);
      activated[5].close(0);

      const settled = await Promise.all(results);
      expect(spawnCount).toBe(6);
      expect(spawnOrder).toEqual(
        Array.from({ length: 6 }, (_, index) => `-task-${index}`),
      );
      expect(maxActiveProcesses).toBe(K);
      expect(activeProcesses).toBe(0);
      // Task 1 (second FIFO slot) was closed with a non-zero exit code.
      expect(settled[1]).toBeInstanceOf(Error);
    });

    it('releases the slot on process error, not only on close', async () => {
      const service = await buildService('1');
      const activated: ProcessControl[] = [];
      let spawnCount = 0;

      (spawn as ReturnType<typeof vi.fn>).mockImplementation(() => {
        spawnCount += 1;
        const { proc, control } = makeControllableProcess();
        activated.push(control);
        return proc;
      });

      const first = service
        .executeFFmpeg(['-task-0'])
        .catch((error: Error) => error);
      const second = service
        .executeFFmpeg(['-task-1'])
        .catch((error: Error) => error);

      await flushMicrotasks();
      expect(spawnCount).toBe(1);

      activated[0].error(new Error('spawn ENOENT'));
      await flushMicrotasks();
      expect(spawnCount).toBe(2);

      activated[1].close(0);
      const [firstResult] = await Promise.all([first, second]);
      expect(firstResult).toBeInstanceOf(Error);
    });

    it.each([undefined, '', '   '])(
      'defaults to a concurrency of 4 when FFMPEG_MAX_CONCURRENCY is %p',
      async (configuredValue) => {
        const service = await buildService(configuredValue);
        let spawnCount = 0;

        (spawn as ReturnType<typeof vi.fn>).mockImplementation(() => {
          spawnCount += 1;
          const { proc } = makeControllableProcess();
          return proc;
        });

        for (let i = 0; i < 5; i += 1) {
          service.executeFFmpeg([`-task-${i}`]).catch(() => undefined);
        }

        await flushMicrotasks();
        expect(spawnCount).toBe(4);
      },
    );

    it.each(['0', '-1', '1.5', 'not-a-number', '9007199254740992'])(
      'rejects invalid runtime FFMPEG_MAX_CONCURRENCY %p',
      async (configuredValue) => {
        await expect(buildService(configuredValue)).rejects.toThrow(
          'FFmpeg concurrency limit must be a positive safe integer',
        );
      },
    );
  });
});

describe('FFmpegCoreService hung processes', () => {
  /** A child that ignores SIGTERM and only exits once SIGKILLed. */
  class HungProcess extends EventEmitter {
    exitCode: number | null = null;
    signalCode: string | null = null;
    readonly stderr = new EventEmitter();
    readonly stdout = new EventEmitter();
    readonly progress = new EventEmitter();
    readonly stdio = [null, this.stdout, this.stderr, this.progress];
    readonly kill = vi.fn((signal: string) => {
      if (signal === 'SIGKILL') {
        this.signalCode = signal;
        setImmediate(() => this.emit('close', null));
      }
      return true;
    });

    report(position: number): void {
      this.progress.emit(
        'data',
        Buffer.from(`out_time_us=${position}\nprogress=continue\n`),
      );
    }
  }

  const spawnMock = spawn as ReturnType<typeof vi.fn>;
  let children: HungProcess[];
  let service: FFmpegCoreService;

  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  const track = (run: Promise<unknown>): { message: string } => {
    const outcome = { message: 'pending' };
    void run.then(
      () => {
        outcome.message = 'resolved';
      },
      (error: Error) => {
        outcome.message = error.message;
      },
    );
    return outcome;
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    children = [];
    spawnMock.mockReset();
    spawnMock.mockImplementation(() => {
      const child = new HungProcess();
      children.push(child);
      return child;
    });
    service = new FFmpegCoreService(
      { debug: vi.fn(), error: vi.fn() } as never,
      {
        getBinaryPaths: () => ({
          ffmpegPath: '/usr/bin/ffmpeg',
          ffprobePath: '/usr/bin/ffprobe',
        }),
      } as never,
      { get: () => '1' } as never,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('kills a stuck encode and frees its slot for the next one', async () => {
    const first = track(service.executeFFmpeg(['-version']));
    void track(service.executeFFmpeg(['-version']));
    await settle();
    expect(children).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(MEDIA_STALL_TIMEOUT_MS);
    await vi.advanceTimersByTimeAsync(MEDIA_KILL_GRACE_MS);
    await settle();

    expect(children[0]?.kill).toHaveBeenLastCalledWith('SIGKILL');
    expect(first.message).toContain('timed out');
    expect(children).toHaveLength(2);
  });

  it('lets a render run as long as its position moves', async () => {
    const run = track(service.executeFFmpeg(['-version']));
    await settle();
    const [child] = children;

    for (let position = 1; position <= 6; position += 1) {
      await vi.advanceTimersByTimeAsync(MEDIA_STALL_TIMEOUT_MS - 1000);
      child?.report(position);
    }
    expect(child?.kill).not.toHaveBeenCalled();
    expect(run.message).toBe('pending');

    // A report that repeats the same position is not progress.
    await vi.advanceTimersByTimeAsync(MEDIA_STALL_TIMEOUT_MS - 1000);
    child?.report(6);
    await vi.advanceTimersByTimeAsync(1000 + MEDIA_KILL_GRACE_MS);
    await settle();

    expect(run.message).toContain('no progress');
  });

  it('ends a capture that keeps moving past the ceiling', async () => {
    const run = track(service.executeFFmpegCapture(['-version']));
    await settle();
    const [child] = children;

    const step = MEDIA_STALL_TIMEOUT_MS / 2;
    for (let elapsed = 0; elapsed < MEDIA_MAX_DURATION_MS; elapsed += step) {
      child?.report(elapsed + 1);
      await vi.advanceTimersByTimeAsync(step);
    }
    await vi.advanceTimersByTimeAsync(MEDIA_KILL_GRACE_MS);
    await settle();

    expect(run.message).toContain('still running after');
  });
});

describe('FifoSemaphore', () => {
  it.each([
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
  ])('rejects invalid construction limit %p', (limit) => {
    expect(() => new FifoSemaphore(limit)).toThrow(RangeError);
  });

  it.each([1, 4, Number.MAX_SAFE_INTEGER])(
    'accepts positive safe integer construction limit %p',
    (limit) => {
      expect(() => new FifoSemaphore(limit)).not.toThrow();
    },
  );
});
