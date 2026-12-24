import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FFmpegTransformService } from '@files/services/ffmpeg/services/ffmpeg-transform.service';
import { createMockLogger } from '@libs/logger/logger.mock';

/** The real encoder, skipped where neither ffmpeg nor ffprobe is on the PATH. */
function isOnPath(binary: string): boolean {
  try {
    execFileSync(binary, ['-version'], { stdio: 'ignore', timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}
const describeRealFFmpeg =
  isOnPath('ffmpeg') && isOnPath('ffprobe') ? describe : describe.skip;

function encode(args: string[]): Buffer {
  return execFileSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', ...args],
    { timeout: 30_000 },
  );
}

/** The average red, green and blue of a video's first frame. */
function firstFrameColor(file: string): number[] {
  return [
    ...encode([
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      'scale=1:1',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      '-',
    ]),
  ];
}

function durationSeconds(file: string): number {
  return Number(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'csv=p=0',
        file,
      ],
      { encoding: 'utf8' },
    ),
  );
}

describeRealFFmpeg('FFmpegTransformService trim with real FFmpeg', () => {
  let dir: string;
  let source: string;
  let transform: FFmpegTransformService;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'genfeed-trim-'));
    source = path.join(dir, 'source.mp4');
    // One red second, then two blue ones, with its only keyframe at the start.
    encode([
      '-f',
      'lavfi',
      '-i',
      'color=red:size=320x240:rate=30:duration=1',
      '-f',
      'lavfi',
      '-i',
      'color=blue:size=320x240:rate=30:duration=2',
      '-f',
      'lavfi',
      '-i',
      'sine=duration=3',
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1[v]',
      '-map',
      '[v]',
      '-map',
      '2:a',
      '-pix_fmt',
      'yuv420p',
      '-g',
      '300',
      '-sc_threshold',
      '0',
      '-y',
      source,
    ]);
    transform = new FFmpegTransformService(
      { executeFFmpeg: async (args: string[]) => encode(args) } as never,
      createMockLogger(),
    );
  });

  afterAll(async () => {
    await fs.rm(dir, { force: true, recursive: true });
  });

  it('starts on the exact frame, even far from a keyframe', async () => {
    const output = path.join(dir, 'rest.mp4');

    await transform.trimVideoToDuration(source, output, 2, 1);

    const [red = 255, , blue = 0] = firstFrameColor(output);
    expect(red).toBeLessThan(60);
    expect(blue).toBeGreaterThan(190);
    expect(durationSeconds(output)).toBeCloseTo(2, 0);
  });

  it('keeps the opening when no start time is given', async () => {
    const output = path.join(dir, 'opening.mp4');

    await transform.trimVideoToDuration(source, output, 1);

    expect(firstFrameColor(output)[0]).toBeGreaterThan(190);
    expect(durationSeconds(output)).toBeLessThan(1.1);
  });
});
