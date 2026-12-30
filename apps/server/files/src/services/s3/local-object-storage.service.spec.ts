import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';
import { ConfigService } from '@files/config/config.service';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { FilesStorageController } from '@files/controllers/files-storage.controller';
import { VideoProcessor } from '@files/processors/video.processor';
import { ChannelVideoJobService } from '@files/services/channel-video/channel-video-job.service';
import type { ClipperReferenceFrameExtractionService } from '@files/services/clipper-reference-frames/clipper-reference-frame-extraction.service';
import type { HookRemixService } from '@files/services/hook-remix/hook-remix.service';
import { S3Module } from '@files/services/s3/s3.module';
import { S3Service } from '@files/services/s3/s3.service';
import type { UploadService } from '@files/services/upload/upload.service';
import { VideoMergeJobService } from '@files/services/video-merge/video-merge-job.service';
import type { YtDlpService } from '@files/services/ytdlp/ytdlp.service';
import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import {
  createMediaWorld,
  createVideoJob,
  type MediaWorld,
} from '@files/shared/testing/media-world.testing';
import { FILE_JOB_TYPES as JOB_TYPES } from '@genfeedai/contracts/queue';
import { asConfigService } from '@libs/config/config.mock';
import { Test } from '@nestjs/testing';
import type { Response } from 'express';

const deployment = vi.hoisted(() => ({ isSelfHosted: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<object>()),
  isSelfHostedDeployment: () => deployment.isSelfHosted,
}));

const MEDIA_URL = 'http://localhost:3012/local';
/** An upload's file is not named after the asset that owns it. */
const UPLOADED = 'ingredients/videos/3f0c-stored-name';

describe('file jobs on a self-hosted install', () => {
  let disk: string;
  let storage: S3Service;
  let world: MediaWorld;

  const resolveStorage = async (): Promise<S3Service> => {
    const settings: Record<string, string> = {
      GENFEED_STORAGE_PATH: disk,
      GENFEEDAI_CDN_URL: MEDIA_URL,
    };
    const module = await Test.createTestingModule({ imports: [S3Module] })
      .overrideProvider(ConfigService)
      .useValue(asConfigService({ get: (key: string) => settings[key] }))
      .compile();
    return module.get(S3Service);
  };
  const put = (key: string, body: string) => {
    mkdirSync(path.dirname(path.join(disk, key)), { recursive: true });
    writeFileSync(path.join(disk, key), body);
  };
  const onDisk = (key: string) => readFileSync(path.join(disk, key), 'utf8');

  beforeEach(async () => {
    deployment.isSelfHosted = true;
    disk = mkdtempSync(path.join(os.tmpdir(), 'genfeed-disk-'));
    world = createMediaWorld();
    storage = await resolveStorage();
    put(UPLOADED, 'clip');
  });

  afterEach(() => {
    world.removeTempDirectories();
    rmSync(disk, { force: true, recursive: true });
  });

  const run = (
    name: VideoJobData['type'],
    params: VideoJobData['params'],
  ): { finished: Promise<unknown>; id: string } => {
    const { completions, ffmpeg, logger, redis, websocket } = world.services;
    const processor = new VideoProcessor(
      ffmpeg,
      {} as HookRemixService,
      new VideoMergeJobService(ffmpeg, storage, websocket, redis, logger),
      storage,
      websocket,
      completions,
      logger,
      {} as ClipperReferenceFrameExtractionService,
      {} as YtDlpService,
      new ChannelVideoJobService(
        ffmpeg,
        storage,
        websocket,
        completions,
        logger,
      ),
    );
    const job = createVideoJob(name, params);
    return { finished: processor.process(job), id: job.data.ingredientId };
  };

  it('resizes an uploaded video and links the result it serves', async () => {
    const { finished, id } = run(JOB_TYPES.RESIZE_VIDEO, {
      height: 1080,
      s3Key: UPLOADED,
      width: 1920,
    });

    expect(await finished).toMatchObject({ success: true });
    expect(onDisk(`ingredients/videos/${id}`)).toBe('resize(clip, 1920x1080)');
    expect(JSON.stringify(world.noticesOf('success'))).toContain(
      `${MEDIA_URL}/ingredients/videos/${id}`,
    );
  });

  it.each([
    [JOB_TYPES.TRIM_VIDEO, { endTime: 5, startTime: 0 }],
    [JOB_TYPES.CLIP_TRIM, { endTime: 5, startTime: 0 }],
    [
      JOB_TYPES.CONVERT_FOR_CHANNEL,
      {
        channelVideoTarget: {
          audioBitrate: 128_000,
          maxVideoBitrate: 20_000_000,
          maxWidth: 1920,
        },
      },
    ],
  ])('runs %s from a link to its own media', async (name, params) => {
    const { finished, id } = run(name, {
      ...params,
      inputPath: `${MEDIA_URL}/${UPLOADED}?v=2`,
    });

    await finished;
    expect(onDisk(`ingredients/videos/${id}`)).toContain('clip');
  });

  it('keeps the audio of an uploaded video', async () => {
    const { finished, id } = run(JOB_TYPES.VIDEO_TO_AUDIO, { s3Key: UPLOADED });

    await finished;
    expect(onDisk(`ingredients/audio/${id}`)).toContain('audio(clip');
  });

  it('hands a stored picture to the workflow steps that ask for it', async () => {
    put('ingredients/images/stored-name', 'picture');
    const controller = new FilesStorageController(
      world.services.logger,
      storage,
      {} as UploadService,
    );

    const file = await controller.downloadFile('images', 'stored-name', {
      set: () => undefined,
    } as unknown as Response);

    expect((await buffer(file.getStream())).toString()).toBe('picture');
  });

  it('merges uploaded videos with their music', async () => {
    put('ingredients/videos/second-stored-name', 'second');
    put('ingredients/audio/song', 'song');

    const { finished, id } = run(JOB_TYPES.MERGE_VIDEOS, {
      music: 'song',
      sourceIds: ['asset-1', 'asset-2'],
      sourceStorageKeys: [UPLOADED, 'ingredients/videos/second-stored-name'],
    });

    await finished;
    const merged = onDisk(`ingredients/videos/${id}`);
    expect(merged).toContain('clip + second');
    expect(merged).toContain('music=song');
  });

  it('streams, copies and deletes a stored file', async () => {
    expect(
      (await buffer(await storage.getFileStream(UPLOADED))).toString(),
    ).toBe('clip');
    await storage.copyFile(UPLOADED, 'provider-inputs/videos/asset-1.mp4');
    expect(onDisk('provider-inputs/videos/asset-1.mp4')).toBe('clip');
    await storage.deleteFile(UPLOADED);
    await expect(storage.getFileStream(UPLOADED)).rejects.toThrow('ENOENT');
  });

  it('keeps to its own files', async () => {
    const target = path.join(FILES_TMP_ROOT, 'self-hosted', 'out.mp4');
    writeFileSync(path.join(disk, '..', `${path.basename(disk)}.txt`), 'other');
    symlinkSync('/etc/hosts', path.join(disk, 'linked'));

    await expect(
      storage.downloadFromUrl('http://localhost:9999/local/clip', target),
    ).rejects.toThrow();
    for (const key of [`../${path.basename(disk)}.txt`, 'linked']) {
      await expect(
        storage.downloadFromUrl(
          `${MEDIA_URL}/${encodeURIComponent(key)}`,
          target,
        ),
      ).rejects.toThrow();
      await expect(storage.getFileStream(key)).rejects.toThrow();
    }
    rmSync(`${disk}.txt`);
  });

  it('refuses its own file above the size limit', async () => {
    await expect(
      storage.downloadFromUrl(
        `${MEDIA_URL}/${UPLOADED}`,
        path.join(FILES_TMP_ROOT, 'self-hosted', 'out.mp4'),
        3,
      ),
    ).rejects.toThrow('exceeds size limit');
  });

  it('leaves a hosted install on S3', async () => {
    deployment.isSelfHosted = false;
    const hosted = await resolveStorage();
    expect(hosted.constructor).toBe(S3Service);
  });
});
