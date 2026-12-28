import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { FFmpegCoreService } from '@files/services/ffmpeg/services/ffmpeg-core.service';
import { buildVideoQaReport } from '@genfeedai/workflows/video-qa';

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
    hasAudioStream: async (file: string) =>
      execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-select_streams',
          'a',
          '-show_entries',
          'stream=codec_type',
          '-of',
          'csv=p=0',
          file,
        ],
        { encoding: 'utf8' },
      ).trim().length > 0,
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
      'color=c=red:size=64x64:rate=10:duration=1',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:size=64x64:rate=10:duration=1',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=if(lt(t\\,0.5)\\,0.2*sin(2*PI*440*t)\\,0):s=48000:d=2',
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1:a=0[v]',
      '-map',
      '[v]',
      '-map',
      '2:a',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      '-pix_fmt',
      'yuv420p',
      '-y',
      path.join(directory, 'signals.mp4'),
    ]);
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
    const still = (source: string, name: string) =>
      encode([
        '-f',
        'lavfi',
        '-i',
        source,
        '-frames:v',
        '1',
        '-y',
        path.join(directory, name),
      ]);
    still('color=c=black:size=64x64', 'blank.png');
    still('testsrc=size=64x64', 'picture.png');
    encode([
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=mono',
      '-t',
      '2',
      '-y',
      path.join(directory, 'silent.mp3'),
    ]);
    await fs.writeFile(path.join(directory, 'broken.png'), 'not a picture');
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

  it('measures a real cut, silence and true peak on an encoded final artifact', async () => {
    const inspection = await service.inspectVideoQa(
      path.join(directory, 'signals.mp4'),
      { blackDurationSeconds: 0.5, freezeDurationSeconds: 2 },
    );
    const report = buildVideoQaReport({
      inspection: { ...inspection, contactSheetUrl: null },
      contract: {
        loudnessTargetLufs: -16,
        loudnessToleranceLufs: 20,
        maximumSilenceSeconds: 0.8,
        maximumTruePeakDbfs: -20,
      },
    });
    expect(report.signalAnalysis?.sceneCuts[0]).toBeCloseTo(1, 1);
    expect(report.signalAnalysis?.silenceSegments[0].start).toBeCloseTo(0.5, 1);
    expect(report.signalAnalysis?.truePeakDbfs).not.toBeNull();
    expect(report.failures.map((failure) => failure.code)).toContain(
      'SILENCE_TOO_LONG',
    );
    expect(report.failures.map((failure) => failure.code)).toContain(
      'TRUE_PEAK_EXCEEDED',
    );
    expect(report.signalAnalysis?.rhythmVerdict).toBe('not_assessed');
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

  const inspect = (name: string, isStill = false) =>
    service.inspectVideoQa(path.join(directory, name), {
      blackDurationSeconds: 0.5,
      freezeDurationSeconds: 2,
      isStill,
    });

  it('tells a blank picture from a real one', async () => {
    const [blank, picture] = await Promise.all([
      inspect('blank.png', true),
      inspect('picture.png', true),
    ]);
    const range = (log: string) =>
      Number(log.match(/signalstats\.YMAX=(\d+)/)?.[1]) -
      Number(log.match(/signalstats\.YMIN=(\d+)/)?.[1]);

    expect(blank.decodeOk).toBe(true);
    expect(range(blank.detectLog)).toBe(0);
    expect(range(picture.detectLog)).toBeGreaterThan(100);
  });

  it('measures a voice, which has no picture to look at', async () => {
    const silent = await inspect('silent.mp3');

    expect(silent.decodeOk).toBe(true);
    expect(silent.detectLog).toBe('');
    expect(silent.loudnessLog).toContain('silence_start');
  });

  it('reports a file that does not open instead of failing', async () => {
    const broken = await inspect('broken.png', true);
    expect(broken.decodeOk).toBe(false);
    expect(
      buildVideoQaReport({
        contract: { loudnessTargetLufs: -16, loudnessToleranceLufs: 20 },
        inspection: { ...broken, contactSheetUrl: null },
      }).width,
    ).toBeFalsy();
  });
});
