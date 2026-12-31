import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConfigService } from '@files/config/config.service';
import { BinaryValidationService } from '@files/services/ffmpeg/config/binary-validation.service';
import {
  FFmpegCoreService,
  FFmpegEffectsService,
  FFmpegMergeService,
  FFmpegService,
  FFmpegTransformService,
} from '@files/services/ffmpeg/services';
import { LocalObjectStorageService } from '@files/services/s3/local-object-storage.service';
import { VideoMergeJobService } from '@files/services/video-merge/video-merge-job.service';
import {
  createMediaWorld,
  createVideoJob,
  type MediaWorld,
} from '@files/shared/testing/media-world.testing';
import { FILE_JOB_TYPES } from '@genfeedai/contracts/queue';
import { asConfigService } from '@libs/config/config.mock';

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

describeRealFFmpeg('merge on a self-hosted disk (real ffmpeg)', () => {
  let disk: string;
  let world: MediaWorld;

  beforeEach(() => {
    disk = mkdtempSync(path.join(os.tmpdir(), 'genfeed-merge-'));
    world = createMediaWorld();
  });
  afterEach(() => {
    world.removeTempDirectories();
    rmSync(disk, { force: true, recursive: true });
  });

  it('joins two uploads into one video that plays, without S3 credentials', async () => {
    const clips = path.join(disk, 'ingredients/videos');
    mkdirSync(clips, { recursive: true });
    for (const [name, color] of [
      ['stored-red', 'red'],
      ['stored-blue', 'blue'],
    ]) {
      execFileSync('ffmpeg', [
        ...['-v', 'error', '-f', 'lavfi'],
        ...['-i', `color=${color}:s=128x128:d=1:r=25`],
        ...['-f', 'lavfi', '-i', 'sine=d=1', '-shortest'],
        ...['-pix_fmt', 'yuv420p', '-f', 'mp4', path.join(clips, name)],
      ]);
    }

    const { logger, redis, websocket } = world.services;
    const settings: Record<string, string> = {
      GENFEED_STORAGE_PATH: disk,
      GENFEEDAI_CDN_URL: 'http://localhost:3012/local',
    };
    const config: ConfigService = asConfigService({
      get: (key: string) => settings[key],
    });
    const binaries = new BinaryValidationService(logger);
    await binaries.validateBinaries();
    const core = new FFmpegCoreService(logger, binaries, config);
    const ffmpeg = new FFmpegService(
      core,
      new FFmpegTransformService(core),
      new FFmpegMergeService(core, logger),
      new FFmpegEffectsService(core, logger),
    );
    const job = createVideoJob(FILE_JOB_TYPES.MERGE_VIDEOS, {
      sourceIds: ['asset-1', 'asset-2'],
      sourceStorageKeys: [
        'ingredients/videos/stored-red',
        'ingredients/videos/stored-blue',
      ],
    });

    await new VideoMergeJobService(
      ffmpeg,
      new LocalObjectStorageService(config),
      websocket,
      redis,
      logger,
    ).process(job);

    const seconds = execFileSync('ffprobe', [
      ...['-v', 'error', '-show_entries', 'format=duration'],
      ...['-of', 'csv=p=0', path.join(clips, job.data.ingredientId)],
    ]);
    expect(Number(seconds)).toBeCloseTo(2, 0);
  }, 60_000);
});
