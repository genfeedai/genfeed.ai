import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import {
  assertYtDlpSource,
  YtDlpService,
} from '@files/services/ytdlp/ytdlp.service';
import { YT_DLP_PROCESS_TIMEOUT_MS } from '@genfeedai/contracts/constants';
import { YOUTUBE_DOWNLOAD_REFUSAL } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Mock, Mocked, MockedFunction } from 'vitest';

vi.mock('node:child_process', () => ({
  spawn: vi.fn(() => {
    const events: Record<string, (...args: unknown[]) => void> = {};
    return {
      emit: (event: string, ...args: unknown[]) => {
        if (events[event]) {
          events[event](...args);
        }
      },
      on: (event: string, cb: (...args: unknown[]) => void) => {
        events[event] = cb;
      },
      kill: vi.fn(),
    };
  }),
}));

vi.mock('node:fs', () => ({
  default: {
    existsSync: vi.fn(),
    mkdirSync: vi.fn(),
    readdirSync: vi.fn(() => []),
    unlinkSync: vi.fn(),
  },
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
  readdirSync: vi.fn(() => []),
  unlinkSync: vi.fn(),
}));

type ProcessHandler = (...args: unknown[]) => void;

type MockProcess = {
  stderr: { on: Mock<(event: string, cb: ProcessHandler) => void> };
  emit: Mock<(event: string, ...args: unknown[]) => void>;
  kill: Mock<(signal: NodeJS.Signals) => boolean>;
  on: Mock<(event: string, cb: ProcessHandler) => void>;
};

function createMockProcess(): MockProcess {
  const events: Record<string, ProcessHandler> = {};
  const stderrEvents: Record<string, ProcessHandler> = {};

  return {
    stderr: {
      on: vi.fn((event: string, cb: ProcessHandler) => {
        stderrEvents[event] = cb;
      }),
    },
    emit: vi.fn((event: string, ...args: unknown[]) => {
      events[event]?.(...args);
    }),
    kill: vi.fn(() => true),
    on: vi.fn((event: string, cb: ProcessHandler) => {
      events[event] = cb;
    }),
  };
}

function useMockProcess(spawnMock: MockedFunction<typeof spawn>): MockProcess {
  const mockProcess = createMockProcess();
  spawnMock.mockReturnValue(mockProcess as unknown as ReturnType<typeof spawn>);
  return mockProcess;
}

function closeProcess(mockProcess: MockProcess, code: number): void {
  const closeHandler = mockProcess.on.mock.calls.find(
    (call) => call[0] === 'close',
  )?.[1];
  closeHandler?.(code);
}

function writeStderr(mockProcess: MockProcess, text: string | Buffer): void {
  const dataHandler = mockProcess.stderr.on.mock.calls.find(
    (call) => call[0] === 'data',
  )?.[1];
  dataHandler?.(typeof text === 'string' ? Buffer.from(text) : text);
}

function failProcess(mockProcess: MockProcess, error: Error): void {
  const errorHandler = mockProcess.on.mock.calls.find(
    (call) => call[0] === 'error',
  )?.[1];
  errorHandler?.(error);
}

describe('YtDlpService', () => {
  let service: YtDlpService;
  let loggerMock: Mocked<LoggerService>;
  let spawnMock: MockedFunction<typeof spawn>;
  let fsMock: Mocked<typeof fs>;

  beforeEach(async () => {
    loggerMock = {
      log: vi.fn(),
      warn: vi.fn(),
    } as unknown as Mocked<LoggerService>;

    spawnMock = spawn as MockedFunction<typeof spawn>;
    fsMock = fs as Mocked<typeof fs>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        YtDlpService,
        { provide: LoggerService, useValue: loggerMock },
      ],
    }).compile();

    service = module.get<YtDlpService>(YtDlpService);

    // Reset all mocks
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  const SOURCE = 'https://www.tiktok.com/@a/video/1';
  const outputPath = path.join(FILES_TMP_ROOT, 'trend-playback', 'a.mp4');
  const download = (url = SOURCE, target = outputPath) =>
    service.downloadShortVideo(url, target, {
      maxDurationSeconds: 180,
      maxFileSizeMb: 80,
    });

  describe('the source gate', () => {
    it.each([
      'https://www.youtube.com/watch?v=abcdefghijk',
      'https://youtu.be/abcdefghijk',
      'https://m.youtube.com/shorts/abcdefghijk',
      'https://music.youtube.com/watch?v=abcdefghijk',
      'https://www.youtube-nocookie.com/embed/abcdefghijk',
      'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
    ])('refuses %s without starting yt-dlp', (url) => {
      expect(() => download(url)).toThrow(YOUTUBE_DOWNLOAD_REFUSAL);
      expect(spawnMock).not.toHaveBeenCalled();
    });

    it.each([
      'https://example.com/video.mp4',
      'http://www.tiktok.com/@a/video/1',
      'not a url',
    ])('refuses %s', (url) => {
      expect(() => assertYtDlpSource(url)).toThrow(BadRequestException);
    });

    it.each([
      SOURCE,
      'https://vm.tiktok.com/abc',
      'https://www.instagram.com/reel/abc',
    ])('allows %s', (url) => {
      expect(assertYtDlpSource(url).toString()).toBe(url);
    });
  });

  describe('downloadShortVideo', () => {
    it('asks for a rendition up to 720 wide, capped in length and size', async () => {
      const mockProcess = useMockProcess(spawnMock);
      fsMock.existsSync.mockReturnValue(true);

      const promise = download();
      closeProcess(mockProcess, 0);

      await expect(promise).resolves.toBe(outputPath);
      expect(spawnMock.mock.calls[0]?.[1]).toEqual([
        '--use-extractors',
        'tiktok.*,vm\\.tiktok,instagram.*',
        '--no-playlist',
        '--socket-timeout',
        '30',
        '--max-filesize',
        '80M',
        '--match-filters',
        'duration<=?180',
        '-f',
        'b[width<=720]/b[height<=720]/w',
        '--remux-video',
        'mp4',
        '-o',
        outputPath,
        '--',
        SOURCE,
      ]);
      expect(JSON.stringify(loggerMock.log.mock.calls)).not.toContain(SOURCE);
    });

    it('rejects an output path outside the files temp root', () => {
      expect(() => download(SOURCE, '/etc/x.mp4')).toThrow(BadRequestException);
    });

    it('reports the ERROR line when ordinary output follows it', async () => {
      const mockProcess = useMockProcess(spawnMock);
      fsMock.existsSync.mockReturnValue(true);

      const promise = download();
      writeStderr(
        mockProcess,
        'ERROR: [TikTok] 1: Video not available\nWARNING: cleaning up\n',
      );
      closeProcess(mockProcess, 1);

      await expect(promise).rejects.toThrow(
        'yt-dlp exited with code 1: ERROR: [TikTok] 1: Video not available',
      );
    });

    it('drops an ERROR line that falls outside the retained tail', async () => {
      const mockProcess = useMockProcess(spawnMock);
      fsMock.existsSync.mockReturnValue(true);

      const promise = download();
      writeStderr(mockProcess, 'ERROR: early\n');
      writeStderr(mockProcess, `${'x'.repeat(5000)}\nlast line\n`);
      closeProcess(mockProcess, 1);

      await expect(promise).rejects.toThrow(
        'yt-dlp exited with code 1: last line',
      );
    });

    it('keeps a multibyte character that is split across stderr chunks', async () => {
      const mockProcess = useMockProcess(spawnMock);
      fsMock.existsSync.mockReturnValue(true);
      const line = Buffer.from('ERROR: caf\u00e9');

      const promise = download();
      writeStderr(mockProcess, line.subarray(0, line.length - 1));
      writeStderr(mockProcess, line.subarray(line.length - 1));
      closeProcess(mockProcess, 1);

      await expect(promise).rejects.toThrow('caf\u00e9');
    });

    it('rejects when the process cannot start', async () => {
      const mockProcess = useMockProcess(spawnMock);

      const promise = download();
      failProcess(mockProcess, new Error('spawn yt-dlp ENOENT'));

      await expect(promise).rejects.toThrow('ENOENT');
    });

    it('kills a timed-out process and removes partial output after close', async () => {
      vi.useFakeTimers();
      const mockProcess = useMockProcess(spawnMock);
      fsMock.existsSync.mockReturnValue(true);

      const promise = download();
      const rejection = expect(promise).rejects.toThrow('yt-dlp timed out');
      await vi.advanceTimersByTimeAsync(YT_DLP_PROCESS_TIMEOUT_MS);

      expect(mockProcess.kill).toHaveBeenCalledWith('SIGKILL');
      closeProcess(mockProcess, 137);

      await rejection;
      expect(fsMock.unlinkSync).toHaveBeenCalledWith(outputPath);
      expect(fsMock.unlinkSync).toHaveBeenCalledWith(`${outputPath}.part`);
      vi.useRealTimers();
    });

    it('rejects a successful process that did not create an output file', async () => {
      const mockProcess = useMockProcess(spawnMock);
      fsMock.existsSync.mockReturnValueOnce(true).mockReturnValue(false);

      const promise = download();
      closeProcess(mockProcess, 0);

      await expect(promise).rejects.toThrow('without creating an output file');
    });
  });
});
