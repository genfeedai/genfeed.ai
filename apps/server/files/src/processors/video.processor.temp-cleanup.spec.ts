import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { TaskProcessor } from '@files/processors/task.processor';
import { VideoProcessor } from '@files/processors/video.processor';
import { FFmpegCoreService } from '@files/services/ffmpeg/services/ffmpeg-core.service';
import { VideoMergeJobService } from '@files/services/video-merge/video-merge-job.service';
import { FILE_JOB_TYPES as JOB_TYPES } from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { Job } from 'bullmq';

/**
 * What a job leaves on disk. The temp directory methods are the real ones; only
 * the media binaries and storage are replaced.
 */
const logger = createMockLogger();
const core = new FFmpegCoreService(
  logger,
  { getBinaryPaths: () => ({ ffmpegPath: '', ffprobePath: '' }) } as never,
  { get: () => undefined } as never,
);
const jobIds: string[] = [];
const jobTypes = [
  'captions',
  'clip',
  'clip-trim',
  'frames',
  'gif',
  'merge',
  'mirror',
  'overlay',
  'portrait',
  'repost-variant',
  'resize',
  'reverse',
  'trim',
];

const fail = async (): Promise<never> => {
  throw new Error('ffmpeg failed');
};
const writeOutput = async (_input: string, output: string) => {
  writeFileSync(output, 'output');
};

function createFfmpeg(operation: typeof writeOutput | typeof fail) {
  return {
    addCaptions: operation,
    addTextOverlay: operation,
    cleanupTempFiles: core.cleanupTempFiles.bind(core),
    convertToGif: operation,
    convertToPortrait: operation,
    extractFrame: operation,
    getTempPath: core.getTempPath.bind(core),
    getVideoMetadata: async () => ({ format: { duration: '10' }, streams: [] }),
    mergeVideos: operation,
    mirrorVideo: operation,
    removeTempDir: core.removeTempDir.bind(core),
    repostVariantVideo: operation,
    resizeVideo: operation,
    reverseVideo: operation,
    trimVideo: operation,
  };
}

const s3 = {
  downloadFile: async (_key: string, destination: string) => {
    writeFileSync(destination, 'source');
  },
  generateS3Key: (folder: string, id: string) => `${folder}/${id}`,
  getPublicUrl: (key: string) => `https://cdn.example/${key}`,
  uploadFile: async () => undefined,
};
const websocket = {
  emitError: async () => undefined,
  emitProgress: async () => undefined,
  emitSuccess: async () => undefined,
};
const publisher = {
  publishFinalFailure: async () => undefined,
  publishOutcome: async () => undefined,
  publishProcessed: async () => undefined,
};

function createProcessor(operation: typeof writeOutput | typeof fail) {
  const ffmpeg = createFfmpeg(operation);
  const merge = new VideoMergeJobService(
    ffmpeg as never,
    s3 as never,
    websocket as never,
    { publish: async () => 1 } as never,
    logger,
  );
  return new VideoProcessor(
    ffmpeg as never,
    {} as never,
    merge,
    s3 as never,
    websocket as never,
    publisher as never,
    logger,
    {} as never,
    {} as never,
    {} as never,
  );
}

function createJob(name: string, params: Record<string, unknown> = {}) {
  const ingredientId = `temp-cleanup-${jobIds.length}`;
  jobIds.push(ingredientId);
  return {
    attemptsMade: 0,
    data: {
      ingredientId,
      metadata: { websocketUrl: '/ws' },
      organizationId: 'org-1',
      params: {
        endTime: 5,
        s3Key: 'ingredients/videos/source',
        sourceIds: ['source-1'],
        startTime: 0,
        ...params,
      },
      userId: 'user-1',
    },
    id: ingredientId,
    name,
    opts: { attempts: 3 },
    updateProgress: async () => undefined,
  } as unknown as Job<never>;
}

const jobDir = (type: string, job: Job<{ ingredientId: string }>) =>
  path.join(FILES_TMP_ROOT, type, job.data.ingredientId);

describe('video job temp files', () => {
  afterAll(() => {
    for (const type of jobTypes) {
      for (const id of jobIds) {
        rmSync(path.join(FILES_TMP_ROOT, type, id), {
          force: true,
          recursive: true,
        });
      }
    }
  });

  it.each([
    ['resize', JOB_TYPES.RESIZE_VIDEO],
    ['captions', JOB_TYPES.ADD_CAPTIONS],
    ['gif', JOB_TYPES.VIDEO_TO_GIF],
    ['reverse', JOB_TYPES.REVERSE_VIDEO],
    ['mirror', JOB_TYPES.MIRROR_VIDEO],
    ['repost-variant', JOB_TYPES.REPOST_VARIANT_VIDEO],
    ['trim', JOB_TYPES.TRIM_VIDEO],
    ['clip-trim', JOB_TYPES.CLIP_TRIM],
    ['overlay', JOB_TYPES.ADD_TEXT_OVERLAY],
    ['portrait', JOB_TYPES.CONVERT_TO_PORTRAIT],
    ['merge', JOB_TYPES.MERGE_VIDEOS],
  ])('leaves nothing behind when a %s job fails', async (type, name) => {
    const job = createJob(name);

    await expect(createProcessor(fail).process(job)).rejects.toThrow();

    expect(existsSync(jobDir(type, job))).toBe(false);
  });

  it('keeps only the output after captions, for the API to upload', async () => {
    const job = createJob(JOB_TYPES.ADD_CAPTIONS, {
      captionContent: '1\n00:00:00,000 --> 00:00:01,000\nHello',
    });

    await createProcessor(async (_input, output) => {
      writeFileSync(output, 'output');
    }).process(job);

    const dir = jobDir('captions', job);
    expect(existsSync(path.join(dir, 'output.mp4'))).toBe(true);
    expect(existsSync(path.join(dir, 'input.mp4'))).toBe(false);
    expect(existsSync(path.join(dir, 'captions.srt'))).toBe(false);
  });

  it.each([
    ['captions', JOB_TYPES.ADD_CAPTIONS],
    ['portrait', JOB_TYPES.CONVERT_TO_PORTRAIT],
  ])(
    'leaves nothing behind after a %s job whose caller reads the stored copy',
    async (type, name) => {
      const job = createJob(name, {
        captionContent: '1\n00:00:00,000 --> 00:00:01,000\nHello',
        isPersistedOutputOnly: true,
      });

      const result = await createProcessor(writeOutput).process(job);

      expect(result).toMatchObject({ success: true });
      expect(result).not.toHaveProperty('outputPath');
      expect(existsSync(jobDir(type, job))).toBe(false);
    },
  );

  it('removes the frames of a failed extraction it made itself', async () => {
    const job = createJob(JOB_TYPES.EXTRACT_FRAMES, {
      inputPath: '/source.mp4',
    });

    await expect(createProcessor(fail).process(job)).rejects.toThrow();

    expect(existsSync(jobDir('frames', job))).toBe(false);
  });

  it('leaves a caller-owned frames directory in place', async () => {
    const outputDir = mkdtempSync(path.join(os.tmpdir(), 'caller-frames-'));
    const job = createJob(JOB_TYPES.EXTRACT_FRAMES, {
      inputPath: '/source.mp4',
      outputDir,
    });

    await expect(createProcessor(fail).process(job)).rejects.toThrow();

    expect(existsSync(outputDir)).toBe(true);
    rmSync(outputDir, { force: true, recursive: true });
  });

  it.each([
    ['resize', 'resize-media'],
    ['clip', 'clip-media'],
  ])('leaves nothing behind when a %s task fails', async (type, name) => {
    const assetId = `temp-cleanup-${jobIds.length}`;
    jobIds.push(assetId);
    const processor = new TaskProcessor(
      createFfmpeg(fail) as never,
      s3 as never,
      websocket as never,
      logger,
    );

    await expect(
      processor.process({
        data: {
          assetId,
          config: { s3Key: 'ingredients/videos/source' },
          organizationId: 'org-1',
          taskId: 'task-1',
          userId: 'user-1',
        },
        id: assetId,
        name,
        updateProgress: async () => undefined,
      } as never),
    ).rejects.toThrow('ffmpeg failed');

    expect(existsSync(path.join(FILES_TMP_ROOT, type, assetId))).toBe(false);
  });
});
