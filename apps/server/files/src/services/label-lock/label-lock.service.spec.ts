import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BinaryValidationService } from '@files/services/ffmpeg/config/binary-validation.service';
import {
  type LabelLockRequest,
  LabelLockService,
} from '@files/services/label-lock/label-lock.service';
import { LABEL_LOCK_PROCESS_TIMEOUT_MS } from '@genfeedai/contracts/constants';
import type { LoggerService } from '@libs/logger/logger.service';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { MockedFunction } from 'vitest';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));

class FakeProcess extends EventEmitter {
  readonly kill = vi.fn(() => true);
  readonly pid = 4242;
  readonly stderr = new EventEmitter();
  readonly stdout = new EventEmitter();

  finish(code: number | null, stderr = '', stdout = ''): void {
    if (stderr) this.stderr.emit('data', Buffer.from(stderr));
    if (stdout) this.stdout.emit('data', Buffer.from(stdout));
    this.emit('close', code);
  }
}

describe('LabelLockService', () => {
  const spawnMock = spawn as MockedFunction<typeof spawn>;
  let dir: string;
  let processes: FakeProcess[];
  let request: LabelLockRequest;
  let service: LabelLockService;
  let logger: { log: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'label-lock-spec-'));
    processes = [];
    spawnMock.mockReset();
    spawnMock.mockImplementation(() => {
      const proc = new FakeProcess();
      processes.push(proc);
      return proc as unknown as ReturnType<typeof spawn>;
    });
    request = {
      labelPath: path.join(dir, 'label.png'),
      markerPath: path.join(dir, 'marker.png'),
      outputPath: path.join(dir, 'out.mp4'),
      shape: 'can',
      videoPath: path.join(dir, 'clip.mp4'),
    };
    logger = { log: vi.fn(), warn: vi.fn() };
    const binaries = {
      getBinaryPaths: () => ({
        ffmpegPath: '/opt/ffmpeg',
        ffprobePath: '/opt/ffprobe',
      }),
    } as unknown as BinaryValidationService;
    service = new LabelLockService(
      binaries,
      logger as unknown as LoggerService,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    fs.rmSync(dir, { force: true, recursive: true });
  });

  it('runs the compositor on the request files with the bundled ffmpeg', async () => {
    const run = service.composite(request);
    await vi.waitFor(() => expect(processes).toHaveLength(1));
    fs.writeFileSync(request.outputPath, 'video');
    processes[0].finish(0, '', '{"frames": 81}\n');

    await expect(run).resolves.toBeUndefined();
    expect(spawnMock.mock.calls[0][0]).toBe('label-lock');
    expect(spawnMock.mock.calls[0][1]).toEqual([
      '--video',
      request.videoPath,
      '--label',
      request.labelPath,
      '--marker',
      request.markerPath,
      '--shape',
      'can',
      '--out',
      request.outputPath,
      '--ffmpeg',
      '/opt/ffmpeg',
    ]);
    expect(logger.log).toHaveBeenCalledWith('label-lock finished', {
      stats: '{"frames": 81}',
    });
  });

  it('reports a clip the compositor cannot label as a bad request with its reason', async () => {
    const run = service.composite(request);
    await vi.waitFor(() => expect(processes).toHaveLength(1));
    processes[0].finish(
      2,
      'label-lock: marker not found on the first frame (score 0.11)\n',
    );

    const error = await run.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect((error as HttpException).message).toBe(
      'The label could not be placed on this clip: label-lock: marker not found on the first frame (score 0.11)',
    );
  });

  it('fails as a server error when the compositor crashes', async () => {
    const run = service.composite(request);
    await vi.waitFor(() => expect(processes).toHaveLength(1));
    processes[0].finish(1, 'Traceback\nMemoryError\n');

    const error = await run.catch((caught: unknown) => caught);
    expect(error).not.toBeInstanceOf(HttpException);
    expect((error as Error).message).toBe(
      'label-lock exited with code 1: MemoryError',
    );
  });

  it('fails when the compositor exits cleanly without writing the video', async () => {
    const run = service.composite(request);
    await vi.waitFor(() => expect(processes).toHaveLength(1));
    processes[0].finish(0);

    await expect(run).rejects.toThrow(
      'label-lock exited without writing a video',
    );
  });

  it('kills the process group of a run that outlives its timeout', async () => {
    vi.useFakeTimers();
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true);
    const run = service.composite(request);
    await vi.waitFor(() => expect(processes).toHaveLength(1));

    vi.advanceTimersByTime(LABEL_LOCK_PROCESS_TIMEOUT_MS);
    if (process.platform !== 'win32') {
      expect(kill).toHaveBeenCalledWith(-4242, 'SIGKILL');
    }
    processes[0].finish(null);

    await expect(run).rejects.toThrow(
      `label-lock timed out after ${LABEL_LOCK_PROCESS_TIMEOUT_MS}ms`,
    );
  });

  it('runs one compositor at a time and starts the next when the first ends', async () => {
    const first = service.composite(request);
    const second = service.composite({ ...request, shape: 'box' });
    await vi.waitFor(() => expect(processes).toHaveLength(1));
    for (let tick = 0; tick < 20; tick += 1) {
      await Promise.resolve();
    }
    expect(processes).toHaveLength(1);

    fs.writeFileSync(request.outputPath, 'video');
    processes[0].finish(0);
    await first;
    await vi.waitFor(() => expect(processes).toHaveLength(2));
    expect(spawnMock.mock.calls[1][1]).toContain('box');
    processes[1].finish(0);
    await second;
  });
});
