import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FFmpegEffectsService } from '@files/services/ffmpeg/services/ffmpeg-effects.service';
import type { LoggerService } from '@libs/logger/logger.service';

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

function encode(args: string[]): void {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], {
    timeout: 30_000,
  });
}

function dimensions(file: string): { height: number; width: number } {
  const [width = 0, height = 0] = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0:s=x',
      file,
    ],
    { encoding: 'utf8' },
  )
    .trim()
    .split('x')
    .map(Number);
  return { height, width };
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

describeRealFFmpeg('FFmpegEffectsService.stackVideos with real FFmpeg', () => {
  let dir: string;
  let effects: FFmpegEffectsService;
  let landscape: string;
  let portrait: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'genfeed-stack-'));
    landscape = path.join(dir, 'landscape.mp4');
    portrait = path.join(dir, 'portrait.mp4');
    // Two seconds at 16:9 and one second at 9:16, so the shorter one ends the stack.
    encode([
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=640x360:rate=30:duration=2',
      '-pix_fmt',
      'yuv420p',
      '-y',
      landscape,
    ]);
    encode([
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=360x640:rate=24:duration=1',
      '-pix_fmt',
      'yuv420p',
      '-y',
      portrait,
    ]);
    effects = new FFmpegEffectsService(
      {
        ensureOutputDir: async () => undefined,
        executeFFmpeg: async (args: string[]) => encode(args),
      } as never,
      { log: () => undefined } as unknown as LoggerService,
    );
  });

  afterAll(async () => {
    await fs.rm(dir, { force: true, recursive: true });
  });

  it('stacks a landscape and a portrait clip into one vertical 9:16 frame', async () => {
    const output = path.join(dir, 'vertical.mp4');

    await effects.stackVideos(landscape, portrait, output, {
      height: 640,
      layout: 'vertical',
      width: 360,
    });

    expect(dimensions(output)).toEqual({ height: 640, width: 360 });
    expect(durationSeconds(output)).toBeLessThan(1.3);
  });

  it('places the clips side by side with the horizontal layout', async () => {
    const output = path.join(dir, 'horizontal.mp4');

    await effects.stackVideos(landscape, portrait, output, {
      height: 360,
      layout: 'horizontal',
      width: 640,
    });

    expect(dimensions(output)).toEqual({ height: 360, width: 640 });
  });

  it('sets a label on a clip with the default brand font and keeps its size', async () => {
    const output = path.join(dir, 'labelled.mp4');

    await effects.addTextOverlay(landscape, output, 'Kling 4.0', {
      position: 'top',
    });

    expect(dimensions(output)).toEqual({ height: 360, width: 640 });
    expect(durationSeconds(output)).toBeGreaterThan(1.9);
  });

  it('refuses a size outside the encoder range', async () => {
    await expect(
      effects.stackVideos(landscape, portrait, path.join(dir, 'x.mp4'), {
        width: 10,
      }),
    ).rejects.toThrow();
  });
});
