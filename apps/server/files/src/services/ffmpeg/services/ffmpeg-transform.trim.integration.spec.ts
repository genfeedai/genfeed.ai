import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { VideoProcessor } from '@files/processors/video.processor';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { FFmpegTransformService } from '@files/services/ffmpeg/services/ffmpeg-transform.service';
import type { FFmpegProgress } from '@files/shared/interfaces/ffmpeg.interfaces';
import { FILE_JOB_TYPES } from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { Job } from 'bullmq';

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
    transform = new FFmpegTransformService({
      executeFFmpeg: async (args: string[]) => encode(args),
    } as never);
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

  it.each([FILE_JOB_TYPES.TRIM_VIDEO, FILE_JOB_TYPES.CLIP_TRIM])(
    'delivers exactly the seconds a %s job asks for',
    async (name) => {
      const uploaded = path.join(dir, `${name}.mp4`);
      const emitProgress = vi.fn(async () => undefined);
      const core = {
        cleanupTempFiles: async () => undefined,
        executeFFmpeg: async (
          args: string[],
          onProgress?: (progress: FFmpegProgress) => void,
        ) => {
          encode(args);
          onProgress?.({ percent: 50 } as FFmpegProgress);
        },
        getTempPath: () => dir,
        removeTempDir: async () => undefined,
      };
      const processor = new VideoProcessor(
        new FFmpegService(
          core as never,
          new FFmpegTransformService(core as never),
          {} as never,
          {} as never,
        ),
        {} as never,
        {} as never,
        {
          downloadFile: async (_key: string, target: string) =>
            fs.copyFile(source, target),
          generateS3Key: () => 'videos/cut',
          getPublicUrl: () => 'https://cdn.example/videos/cut',
          uploadFile: async (_key: string, file: string) =>
            fs.copyFile(file, uploaded),
        } as never,
        { emitError: async () => undefined, emitProgress } as never,
        { publishOutcome: async () => undefined } as never,
        createMockLogger(),
        {} as never,
        {} as never,
        {} as never,
      );

      await processor.process({
        data: {
          ingredientId: 'cut',
          metadata: { websocketUrl: '/ws' },
          organizationId: 'org-1',
          params: { endTime: 3, s3Key: 'videos/source', startTime: 1 },
          userId: 'user-1',
        },
        id: 'job-1',
        name,
      } as unknown as Job<never>);

      const [red = 255, , blue = 0] = firstFrameColor(uploaded);
      expect(red).toBeLessThan(60);
      expect(blue).toBeGreaterThan(190);
      expect(Math.abs(durationSeconds(uploaded) - 2)).toBeLessThan(0.1);
      expect(emitProgress).toHaveBeenCalled();
    },
  );
});
