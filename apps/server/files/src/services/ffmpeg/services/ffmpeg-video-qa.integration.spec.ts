import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { FFmpegCoreService } from '@files/services/ffmpeg/services/ffmpeg-core.service';

function hasBinary(name: string): boolean {
  try {
    execFileSync(name, ['-version'], { stdio: 'ignore', timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

const describeRealFFmpeg =
  hasBinary('ffmpeg') && hasBinary('ffprobe') ? describe : describe.skip;

function run(args: string[]): { code: number; stderr: string } {
  const result = spawnSync('ffmpeg', args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30_000,
  });
  return { code: result.status ?? 1, stderr: result.stderr ?? '' };
}

/** A core that runs the real binaries, as the files service does. */
function realCore(): FFmpegCoreService {
  return {
    executeFFmpeg: async (args: string[]) => {
      run(args);
    },
    executeFFmpegCapture: async (args: string[]) => {
      const result = run(args);
      return { code: result.code, stderr: result.stderr, stdout: '' };
    },
    hasAudioStream: async () => false,
    probe: async (file: string) =>
      JSON.parse(
        execFileSync(
          'ffprobe',
          ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file],
          { encoding: 'utf8', timeout: 10_000 },
        ),
      ),
  } as unknown as FFmpegCoreService;
}

describeRealFFmpeg('real FFmpeg video QA for the judge pass', () => {
  let directory: string;
  let service: FFmpegService;

  function encode(args: string[]): void {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], {
      timeout: 30_000,
    });
  }

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'genfeed-judge-'));
    encode([
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=180x320:rate=24:duration=2',
      '-pix_fmt',
      'yuv420p',
      '-y',
      path.join(directory, 'clip.mp4'),
    ]);
    // The same picture inside black bars top and bottom.
    encode([
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=180x240:rate=24:duration=2',
      '-vf',
      'pad=180:320:0:40:black',
      '-pix_fmt',
      'yuv420p',
      '-y',
      path.join(directory, 'boxed.mp4'),
    ]);
    encode([
      '-sseof',
      '-0.05',
      '-i',
      path.join(directory, 'clip.mp4'),
      '-frames:v',
      '1',
      '-y',
      path.join(directory, 'last.png'),
    ]);
    // A JPEG under a neutral name, as the controller stores a download.
    encode([
      '-f',
      'lavfi',
      '-i',
      'color=c=red:size=180x320',
      '-frames:v',
      '1',
      '-y',
      path.join(directory, 'other.jpg'),
    ]);
    await fs.rename(
      path.join(directory, 'other.jpg'),
      path.join(directory, 'other.frame'),
    );
    service = new FFmpegService(
      realCore(),
      {} as never,
      {} as never,
      {} as never,
    );
  });

  afterAll(async () => {
    await fs.rm(directory, { force: true, recursive: true });
  });

  it('scores the clip near 1 against its own last frame and low against another image', async () => {
    const same = await service.inspectVideoQa(
      path.join(directory, 'clip.mp4'),
      {
        blackDurationSeconds: 0.5,
        endFramePath: path.join(directory, 'last.png'),
        freezeDurationSeconds: 2,
      },
    );
    const other = await service.inspectVideoQa(
      path.join(directory, 'clip.mp4'),
      {
        blackDurationSeconds: 0.5,
        endFramePath: path.join(directory, 'other.frame'),
        freezeDurationSeconds: 2,
      },
    );

    expect(same.endFrameSsim).toBeGreaterThan(0.9);
    expect(other.endFrameSsim).toBeLessThan(0.5);
  });

  it('logs the picture area inside black bars when the border check is on', async () => {
    const boxed = await service.inspectVideoQa(
      path.join(directory, 'boxed.mp4'),
      {
        blackDurationSeconds: 0.5,
        freezeDurationSeconds: 2,
        isBorderCheckEnabled: true,
      },
    );
    const plain = await service.inspectVideoQa(
      path.join(directory, 'clip.mp4'),
      { blackDurationSeconds: 0.5, freezeDurationSeconds: 2 },
    );

    expect(boxed.detectLog).toMatch(/crop=180:240:0:40/);
    expect(plain.detectLog).not.toMatch(/crop=/);
    expect(plain.endFrameSsim).toBeNull();
  });
});
