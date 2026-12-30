import { VideoProcessor } from '@files/processors/video.processor';
import { ChannelVideoJobService } from '@files/services/channel-video/channel-video-job.service';
import type { ClipperReferenceFrameExtractionService } from '@files/services/clipper-reference-frames/clipper-reference-frame-extraction.service';
import type {
  HookRemixJobData,
  HookRemixResult,
} from '@files/services/hook-remix/hook-remix.interfaces';
import type { HookRemixService } from '@files/services/hook-remix/hook-remix.service';
import { VideoMergeJobService } from '@files/services/video-merge/video-merge-job.service';
import type { YtDlpService } from '@files/services/ytdlp/ytdlp.service';
import type {
  JobResult,
  VideoJobData,
} from '@files/shared/interfaces/job.interface';
import {
  createMediaWorld,
  createVideoJob,
  type MediaWorld,
} from '@files/shared/testing/media-world.testing';
import { FILE_JOB_TYPES as JOB_TYPES } from '@genfeedai/contracts/queue';
import type { Job } from 'bullmq';

const SOURCE = { s3Key: 'ingredients/videos/source' };
const SRT = '1\n00:00:00,000 --> 00:00:05,000\nHello';
const YOUTUBE_URL = 'https://www.youtube.com/watch?v=test';
const REMOTE_URL = 'https://media.example.test/library-video.mp4';
const TEN_GIGABYTES = 10 * 1024 * 1024 * 1024;

/** Every job type that turns one video into another file, and what it stores. */
const ENCODES = [
  {
    folder: 'videos',
    name: JOB_TYPES.RESIZE_VIDEO,
    params: { height: 1080, width: 1920 },
    stored: 'resize(clip, 1920x1080)',
    temp: 'resize',
    type: 'video/mp4',
  },
  {
    folder: 'videos',
    name: JOB_TYPES.ADD_CAPTIONS,
    params: { captionContent: 'Hi' },
    stored: 'captions(clip, srt="Hi")',
    temp: 'captions',
    type: 'video/mp4',
  },
  {
    folder: 'gifs',
    name: JOB_TYPES.VIDEO_TO_GIF,
    params: { fps: 15, width: 480 },
    stored: 'gif(clip, fps=15, width=480)',
    temp: 'gif',
    type: 'image/gif',
  },
  {
    folder: 'videos',
    name: JOB_TYPES.REVERSE_VIDEO,
    params: {},
    stored: 'reverse(clip)',
    temp: 'reverse',
    type: 'video/mp4',
  },
  {
    folder: 'videos',
    name: JOB_TYPES.MIRROR_VIDEO,
    params: {},
    stored: 'mirror(clip)',
    temp: 'mirror',
    type: 'video/mp4',
  },
  {
    folder: 'videos',
    name: JOB_TYPES.REPOST_VARIANT_VIDEO,
    params: { isMirrored: true, speed: 1.1, trimStartSeconds: 2, zoom: 1.05 },
    stored:
      'variant(clip, isMirrored=true, speed=1.1, trimStartSeconds=2, zoom=1.05)',
    temp: 'repost-variant',
    type: 'video/mp4',
  },
  {
    folder: 'videos',
    name: JOB_TYPES.ADD_TEXT_OVERLAY,
    params: { position: 'top', text: 'Hello World' },
    stored: 'overlay(clip, "Hello World", montserrat-bold.ttf, top)',
    temp: 'overlay',
    type: 'video/mp4',
  },
  {
    folder: 'videos',
    name: JOB_TYPES.CONVERT_TO_PORTRAIT,
    params: { framingMode: 'contain-blur', height: 1280, width: 720 },
    stored: 'portrait(clip, 720x1280, contain-blur)',
    temp: 'portrait',
    type: 'video/mp4',
  },
] as const;

/** The jobs whose finished state reaches the API through the completion queue. */
const REPORTED = [
  JOB_TYPES.RESIZE_VIDEO,
  JOB_TYPES.REVERSE_VIDEO,
  JOB_TYPES.MIRROR_VIDEO,
  JOB_TYPES.REPOST_VARIANT_VIDEO,
  JOB_TYPES.ADD_TEXT_OVERLAY,
  JOB_TYPES.CONVERT_FOR_CHANNEL,
] as const;

const CHANNEL_TARGET = {
  audioBitrate: 128_000,
  maxVideoBitrate: 20_000_000,
  maxWidth: 1920,
};

/** An error that ends the job at once: the queue never runs it again. */
const givesUp = (message: string) => ({ message, name: 'UnrecoverableError' });

describe('VideoProcessor', () => {
  let world: MediaWorld;
  let processor: VideoProcessor;
  let hookRemixes: HookRemixJobData[];
  let hookRemixResult: HookRemixResult;
  let youtubeLimits: Array<number | undefined>;

  const run = (job: Job<VideoJobData>) =>
    processor.process(job) as Promise<JobResult>;
  /** The object a job stored for its own ingredient. */
  const output = (job: Job<VideoJobData>, folder = 'videos') =>
    world.storedFiles()[`ingredients/${folder}/${job.data.ingredientId}`];

  beforeEach(() => {
    world = createMediaWorld();
    world.store(SOURCE.s3Key, 'clip');
    world.web.set(REMOTE_URL, 'remote clip');
    world.web.set(YOUTUBE_URL, 'youtube clip');
    hookRemixes = [];
    hookRemixResult = { success: true };
    youtubeLimits = [];

    const { completions, ffmpeg, logger, redis, s3, websocket } =
      world.services;
    processor = new VideoProcessor(
      ffmpeg,
      {
        processHookRemix: async (data: HookRemixJobData) => {
          hookRemixes.push(data);
          return hookRemixResult;
        },
      } as unknown as HookRemixService,
      new VideoMergeJobService(ffmpeg, s3, websocket, redis, logger),
      s3,
      websocket,
      completions,
      logger,
      {
        extract: async (input: unknown) => ({ requested: input }),
      } as unknown as ClipperReferenceFrameExtractionService,
      {
        downloadVideo: async (
          url: string,
          destination: string,
          options?: { maxDurationSeconds?: number },
        ) => {
          youtubeLimits.push(options?.maxDurationSeconds);
          await s3.downloadFromUrl(url, destination);
          return destination;
        },
      } as unknown as YtDlpService,
      new ChannelVideoJobService(ffmpeg, s3, websocket, completions, logger),
    );
  });

  afterEach(() => {
    world.removeTempDirectories();
  });

  describe.each(ENCODES)(
    '$name',
    ({ folder, name, params, stored, temp, type }) => {
      const createJob = (options?: Parameters<typeof createVideoJob>[2]) =>
        createVideoJob(name, { ...SOURCE, ...params }, options);

      it('stores the encoded file and tells the browser where it is', async () => {
        const job = createJob();
        const key = `ingredients/${folder}/${job.data.ingredientId}`;

        const result = await run(job);

        expect(result).toMatchObject({ s3Key: key, success: true });
        expect(output(job, folder)).toBe(stored);
        expect(world.storedType(key)).toBe(type);
        expect(world.noticesOf('success')).toEqual([
          {
            kind: 'success',
            message: {
              ingredientId: job.data.ingredientId,
              s3Key: key,
              url: `https://cdn.test/${key}`,
            },
            path: job.data.metadata.websocketUrl,
            room: 'room-1',
            userId: 'user-1',
          },
        ]);
        expect(world.noticesOf('progress')).toMatchObject([
          { message: { percent: 50 }, room: 'room-1', userId: 'user-1' },
        ]);
      });

      it('leaves the output on disk for the API to upload, without the input', async () => {
        const job = createJob();

        const result = await run(job);

        const file = folder === 'gifs' ? 'output.gif' : 'output.mp4';
        expect(world.filesLeft(temp, job.data.ingredientId)).toEqual([file]);
        expect(result.outputPath).toMatch(
          new RegExp(`${temp}/${job.data.ingredientId}/${file}$`),
        );
      });

      it('reads the source from its address when it has no stored key', async () => {
        const job = createVideoJob(name, { ...params, inputPath: REMOTE_URL });

        await run(job);

        expect(output(job, folder)).toBe(stored.replace('clip', 'remote clip'));
      });

      it('stores nothing and reports the error when the encode fails', async () => {
        const job = createJob();
        world.fail('encode', 'ffmpeg died');

        await expect(run(job)).rejects.toThrow('ffmpeg died');

        expect(output(job, folder)).toBeUndefined();
        expect(world.filesLeft(temp, job.data.ingredientId)).toEqual([]);
        expect(world.noticesOf('success')).toEqual([]);
        expect(world.noticesOf('error')).toEqual([
          {
            kind: 'error',
            message: 'ffmpeg died',
            path: job.data.metadata.websocketUrl,
            room: 'room-1',
            userId: 'user-1',
          },
        ]);
      });
    },
  );

  it('shows half way when ffmpeg reports progress without a percentage', async () => {
    world.progress = {
      bitrate: '900k',
      fps: 25,
      frames: 100,
      q: 28,
      size: '1kB',
      speed: '1x',
      time: '00:00:05',
    };

    await run(createVideoJob(JOB_TYPES.RESIZE_VIDEO, SOURCE));

    expect(world.noticesOf('progress')).toMatchObject([
      { message: { frames: 100, percent: 50, time: '00:00:05' } },
    ]);
  });

  it.each([
    [JOB_TYPES.RESIZE_VIDEO, 'resize(clip, 1080x1920)'],
    [JOB_TYPES.CONVERT_TO_PORTRAIT, 'portrait(clip, 1080x1920)'],
    [
      JOB_TYPES.ADD_TEXT_OVERLAY,
      'overlay(clip, "", montserrat-bold.ttf, bottom)',
    ],
  ])('%s falls back to its defaults', async (name, stored) => {
    const job = createVideoJob(name, SOURCE);

    await run(job);

    expect(output(job)).toBe(stored);
  });

  it.each([
    ['poppins-bold', 'poppins-bold.ttf'],
    ['../../etc/passwd', 'montserrat-bold.ttf'],
  ])('renders overlay text for font %s in %s', async (fontFamily, file) => {
    const job = createVideoJob(JOB_TYPES.ADD_TEXT_OVERLAY, {
      ...SOURCE,
      fontFamily,
      text: 'Hi',
    });

    await run(job);

    expect(output(job)).toBe(`overlay(clip, "Hi", ${file}, bottom)`);
  });

  describe.each(REPORTED)('completion of %s (#10881)', (name) => {
    const params = { ...SOURCE, channelVideoTarget: CHANNEL_TARGET };

    it('is queued for the API with the stored file', async () => {
      const job = createVideoJob(name, params);
      const key = `ingredients/videos/${job.data.ingredientId}`;

      const result = await run(job);

      expect(world.completions).toEqual([
        {
          error: undefined,
          ingredientId: job.data.ingredientId,
          organizationId: 'org-1',
          result: {
            ingredientId: job.data.ingredientId,
            outputPath: result.outputPath,
            s3Key: key,
            url: `https://cdn.test/${key}`,
          },
          status: 'completed',
          timestamp: expect.any(String),
          userId: 'user-1',
        },
      ]);
    });

    it('fails the job when it cannot be queued, so the job runs again', async () => {
      world.fail('completion queue', 'redis down');

      await expect(run(createVideoJob(name, params))).rejects.toThrow(
        'redis down',
      );
    });

    it('reports a failure on the last attempt only', async () => {
      world.fail('encode', 'ffmpeg died');

      await expect(run(createVideoJob(name, params))).rejects.toThrow(
        'ffmpeg died',
      );
      expect(world.completions).toEqual([]);

      const last = createVideoJob(name, params, { attemptsMade: 2 });
      await expect(run(last)).rejects.toThrow('ffmpeg died');
      expect(world.completions).toMatchObject([
        {
          error: 'ffmpeg died',
          ingredientId: last.data.ingredientId,
          organizationId: 'org-1',
          status: 'failed',
          userId: 'user-1',
        },
      ]);
    });
  });

  it('keeps the original error when the failure cannot be queued either', async () => {
    world.fail('encode', 'ffmpeg died');
    world.fail('completion queue', 'redis down');

    await expect(
      run(createVideoJob(JOB_TYPES.RESIZE_VIDEO, SOURCE, { attemptsMade: 2 })),
    ).rejects.toThrow('ffmpeg died');

    expect(world.errors).toContain(
      'Failed to queue video completion event: Error: redis down',
    );
  });

  describe('channel conversion', () => {
    it('stores a copy within the requested limits and keeps nothing on disk', async () => {
      const job = createVideoJob(JOB_TYPES.CONVERT_FOR_CHANNEL, {
        ...SOURCE,
        channelVideoTarget: CHANNEL_TARGET,
      });

      await expect(run(job)).resolves.toMatchObject({ success: true });

      expect(output(job)).toBe(
        'channel(clip, audioBitrate=128000, maxVideoBitrate=20000000, maxWidth=1920)',
      );
      expect(world.filesLeft('channel-video', job.data.ingredientId)).toEqual(
        [],
      );
    });

    it('stores nothing when the encode fails', async () => {
      const job = createVideoJob(JOB_TYPES.CONVERT_FOR_CHANNEL, {
        ...SOURCE,
        channelVideoTarget: CHANNEL_TARGET,
      });
      world.fail('encode', 'encode failed');

      await expect(run(job)).rejects.toThrow('encode failed');

      expect(world.storedFiles()).toEqual({ [SOURCE.s3Key]: 'clip' });
    });

    it('refuses a job without target limits', async () => {
      await expect(
        run(createVideoJob(JOB_TYPES.CONVERT_FOR_CHANNEL, SOURCE)),
      ).rejects.toThrow('no target limits');
    });
  });

  it('hands a merge to the merge service', async () => {
    world.store('ingredients/videos/first', 'first');
    world.store('ingredients/videos/second', 'second');
    const job = createVideoJob(JOB_TYPES.MERGE_VIDEOS, {
      sourceIds: ['first', 'second'],
    });

    await expect(run(job)).resolves.toMatchObject({ success: true });

    expect(output(job)).toBe('merge(first + second)');
  });

  describe('captions', () => {
    const createJob = (
      params: VideoJobData['params'],
      options?: Parameters<typeof createVideoJob>[2],
    ) =>
      createVideoJob(JOB_TYPES.ADD_CAPTIONS, { ...SOURCE, ...params }, options);

    it('reports the size of the captioned file, not of the input', async () => {
      const job = createJob({ captionContent: SRT });

      const result = await run(job);

      expect(result).toMatchObject({
        jobId: String(job.id),
        jobType: JOB_TYPES.ADD_CAPTIONS,
        url: `https://cdn.test/ingredients/videos/${job.data.ingredientId}`,
      });
      expect(result.size).toBe(output(job).length);
    });

    it('mutes the captioned file when asked', async () => {
      const job = createJob({ captionContent: 'Hi', isMuteVideoAudio: true });

      await run(job);

      expect(output(job)).toBe('captions(clip, srt="Hi", muted)');
    });

    it('only strips the sound when muting without captions', async () => {
      const job = createJob({ captionContent: '', isMuteVideoAudio: true });

      await run(job);

      expect(output(job)).toBe('captions(clip, muted)');
    });
  });

  /**
   * The clip pipeline waits for its three steps by job id. Other jobs of the
   * same type must not look like one of them.
   */
  describe.each([
    {
      name: JOB_TYPES.ADD_CAPTIONS,
      params: { captionContent: 'Hi' },
    },
    { name: JOB_TYPES.CONVERT_TO_PORTRAIT, params: {} },
    { name: JOB_TYPES.CLIP_TRIM, params: { endTime: 40, startTime: 10 } },
  ])('raw-cut step $name', ({ name, params }) => {
    const id = `raw-cut-step-${name}`;
    const createJob = (options: Parameters<typeof createVideoJob>[2]) =>
      createVideoJob(name, { ...SOURCE, ...params }, options);

    it('reports its completion under its own job id', async () => {
      const job = createJob({ id });
      const key = `ingredients/videos/${job.data.ingredientId}`;

      await run(job);

      expect(world.completions).toMatchObject([
        {
          ingredientId: job.data.ingredientId,
          organizationId: 'org-1',
          result: {
            jobId: id,
            jobType: name,
            s3Key: key,
            url: `https://cdn.test/${key}`,
          },
          status: 'completed',
          userId: 'user-1',
        },
      ]);
    });

    it('reports a failure on the last attempt only', async () => {
      world.fail('encode', 'ffmpeg died');

      await expect(run(createJob({ id }))).rejects.toThrow('ffmpeg died');
      expect(world.completions).toEqual([]);

      const last = createJob({ attemptsMade: 2, id });
      await expect(run(last)).rejects.toThrow('ffmpeg died');
      expect(world.completions).toMatchObject([
        {
          error: 'ffmpeg died',
          ingredientId: last.data.ingredientId,
          result: { jobId: id, jobType: name },
          status: 'failed',
        },
      ]);
    });

    it('stays silent about a failed job that is not a raw-cut step', async () => {
      world.fail('encode', 'ffmpeg died');

      await expect(run(createJob({ attemptsMade: 2 }))).rejects.toThrow(
        'ffmpeg died',
      );

      expect(world.completions).toEqual([]);
    });
  });

  it.each([JOB_TYPES.ADD_CAPTIONS, JOB_TYPES.CONVERT_TO_PORTRAIT])(
    'does not report an ordinary %s job as a raw-cut step',
    async (name) => {
      await run(createVideoJob(name, { ...SOURCE, captionContent: 'Hi' }));

      expect(world.completions).toEqual([]);
    },
  );

  describe('trim', () => {
    const createJob = (params: VideoJobData['params']) =>
      createVideoJob(JOB_TYPES.TRIM_VIDEO, { ...SOURCE, ...params });

    it('stores the asked range and reports it', async () => {
      const job = createJob({ endTime: 15, startTime: 5 });
      const key = `ingredients/videos/${job.data.ingredientId}`;

      await expect(run(job)).resolves.toMatchObject({ s3Key: key });

      expect(output(job)).toBe('trim(clip, 10s from 5s)');
      expect(world.completions).toMatchObject([
        {
          result: {
            duration: 10,
            endTime: 15,
            ingredientId: job.data.ingredientId,
            s3Key: key,
            startTime: 5,
            url: `https://cdn.test/${key}`,
          },
          status: 'completed',
        },
      ]);
      expect(world.filesLeft('trim', job.data.ingredientId)).toEqual([
        'output.mp4',
      ]);
    });

    it('starts at the beginning when no start is given', async () => {
      const job = createJob({ endTime: 10 });

      await run(job);

      expect(output(job)).toBe('trim(clip, 10s from 0s)');
    });

    it.each([
      [2, 'stored'],
      [15, 'stored'],
      [1, 'refused'],
      [20, 'refused'],
    ])('a %i second trim is %s', async (endTime, outcome) => {
      const job = createJob({ endTime, startTime: 0 });

      if (outcome === 'stored') {
        await run(job);
        expect(output(job)).toBe(`trim(clip, ${endTime}s from 0s)`);
        return;
      }
      await expect(run(job)).rejects.toThrow(
        'Trim duration must be between 2 and 15 seconds',
      );
      expect(output(job)).toBeUndefined();
      expect(world.noticesOf('error')).toHaveLength(1);
      expect(world.filesLeft('trim', job.data.ingredientId)).toEqual([]);
    });
  });

  describe('clip trim', () => {
    it('cuts a range longer than an ordinary trim allows and keeps nothing on disk', async () => {
      const job = createVideoJob(JOB_TYPES.CLIP_TRIM, {
        ...SOURCE,
        endTime: 40,
        startTime: 10,
      });
      const key = `ingredients/videos/${job.data.ingredientId}`;

      await expect(run(job)).resolves.toMatchObject({
        jobId: String(job.id),
        jobType: JOB_TYPES.CLIP_TRIM,
        s3Key: key,
        success: true,
        url: `https://cdn.test/${key}`,
      });

      expect(output(job)).toBe('trim(clip, 30s from 10s)');
      expect(world.completions).toMatchObject([
        { result: { duration: 30, endTime: 40, startTime: 10 } },
      ]);
      expect(world.filesLeft('clip-trim', job.data.ingredientId)).toEqual([]);
    });

    it('reads the source from its address when it has no stored key', async () => {
      const job = createVideoJob(JOB_TYPES.CLIP_TRIM, {
        endTime: 40,
        inputPath: REMOTE_URL,
        startTime: 10,
      });

      await run(job);

      expect(output(job)).toBe('trim(remote clip, 30s from 10s)');
    });

    it('tells the browser when the cut fails', async () => {
      const job = createVideoJob(JOB_TYPES.CLIP_TRIM, {
        ...SOURCE,
        endTime: 9,
      });
      world.fail('encode', 'ffmpeg died');

      await expect(run(job)).rejects.toThrow('ffmpeg died');

      expect(world.noticesOf('error')).toMatchObject([
        { message: 'ffmpeg died', userId: 'user-1' },
      ]);
      expect(world.filesLeft('clip-trim', job.data.ingredientId)).toEqual([]);
    });
  });

  describe('video to audio', () => {
    const createJob = (params: VideoJobData['params']) =>
      createVideoJob(JOB_TYPES.VIDEO_TO_AUDIO, params);
    const audio = (job: Job<VideoJobData>) => output(job, 'audio');
    /** Nothing but the source that was there before the job. */
    const expectNothingStored = () =>
      expect(world.storedFiles()).toEqual({ [SOURCE.s3Key]: 'clip' });

    it('stores an mp3 and keeps nothing on disk', async () => {
      const job = createJob(SOURCE);
      const key = `ingredients/audio/${job.data.ingredientId}`;

      await expect(run(job)).resolves.toMatchObject({
        s3Key: key,
        success: true,
        url: `https://cdn.test/${key}`,
      });

      expect(audio(job)).toBe(
        'audio(clip, audioBitrate=128k, audioCodec=libmp3lame, format=mp3)',
      );
      expect(world.storedType(key)).toBe('audio/mpeg');
      expect(world.filesLeft('audio', job.data.ingredientId)).toEqual([]);
    });

    it('encodes with the audio settings the caller chose', async () => {
      const job = createJob({
        ...SOURCE,
        audioBitrate: '256k',
        audioCodec: 'aac',
        audioFormat: 'm4a',
      });

      await run(job);

      expect(audio(job)).toBe(
        'audio(clip, audioBitrate=256k, audioCodec=aac, format=m4a)',
      );
    });

    it('keeps a copy of a YouTube source and reports its length', async () => {
      world.probes.set('youtube clip', { duration: '10' });
      const job = createJob({ inputPath: YOUTUBE_URL });
      const key = `ingredients/videos/${job.data.ingredientId}`;

      await expect(run(job)).resolves.toMatchObject({
        sourceDurationSeconds: 10,
        sourceS3Key: key,
        sourceUrl: `https://cdn.test/${key}`,
      });

      expect(output(job)).toBe('youtube clip');
      expect(audio(job)).toContain('audio(youtube clip');
      expect(youtubeLimits).toEqual([undefined]);
    });

    it('keeps a copy of a remote source under a key of its own when asked', async () => {
      const job = createJob({ inputPath: REMOTE_URL, materializeSource: true });

      const { sourceS3Key = '', sourceUrl } = await run(job);

      expect(sourceS3Key).toMatch(
        new RegExp(
          `^clipper-sources/org-1/${job.data.ingredientId}/[\\w-]{36}/source\\.mp4$`,
        ),
      );
      expect(sourceUrl).toBe(`https://cdn.test/${sourceS3Key}`);
      expect(world.storedFiles()[sourceS3Key]).toBe('remote clip');
      // `ingredients/videos/<id>` may be the user's own Library asset.
      expect(output(job)).toBeUndefined();
      expect(world.fetched).toEqual([
        { maxBytes: TEN_GIGABYTES, url: REMOTE_URL },
      ]);
    });

    it('keeps no copy of a remote source unless asked', async () => {
      const job = createJob({ inputPath: REMOTE_URL });

      const result = await run(job);

      expect(result.sourceS3Key).toBeUndefined();
      expect(Object.keys(world.storedFiles())).toEqual([
        SOURCE.s3Key,
        `ingredients/audio/${job.data.ingredientId}`,
      ]);
    });

    it('stores nothing when the download is refused', async () => {
      world.fail('download', 'Media download exceeds size limit');
      const job = createJob({ inputPath: REMOTE_URL, materializeSource: true });

      await expect(run(job)).rejects.toThrow('size limit');

      expectNothingStored();
      expect(world.filesLeft('audio', job.data.ingredientId)).toEqual([]);
      expect(world.noticesOf('error')).toMatchObject([
        { message: 'Media download exceeds size limit' },
      ]);
    });

    it('refuses a YouTube source longer than six hours', async () => {
      world.probes.set('youtube clip', { duration: String(6 * 60 * 60 + 1) });

      await expect(
        run(createJob({ inputPath: YOUTUBE_URL })),
      ).rejects.toMatchObject(
        givesUp('Clip sources may be up to 6 hours long.'),
      );

      expectNothingStored();
    });

    it('refuses a YouTube source over the limit the caller set', async () => {
      world.probes.set('youtube clip', { duration: String(61 * 60) });

      await expect(
        run(createJob({ inputPath: YOUTUBE_URL, maxDurationSeconds: 60 * 60 })),
      ).rejects.toMatchObject(
        givesUp('This video is longer than 60 minutes. Pick a shorter one.'),
      );

      expectNothingStored();
      // The downloader gets the limit too, and can refuse before it downloads.
      expect(youtubeLimits).toEqual([60 * 60]);
    });

    it.each([
      ['over the limit', String(61 * 60)],
      ['of unreadable length', undefined],
    ])('refuses a stored upload %s', async (_name, duration) => {
      world.probes.set('clip', { duration });

      await expect(
        run(createJob({ ...SOURCE, maxDurationSeconds: 60 * 60 })),
      ).rejects.toMatchObject(
        givesUp('This video is longer than 60 minutes. Pick a shorter one.'),
      );

      expectNothingStored();
    });

    it('takes a stored upload that is exactly as long as the limit', async () => {
      world.probes.set('clip', { duration: String(60 * 60) });
      const job = createJob({ ...SOURCE, maxDurationSeconds: 60 * 60 });

      await run(job);

      expect(audio(job)).toContain('audio(clip');
    });

    it.each([
      ['YouTube', { inputPath: YOUTUBE_URL }],
      ['remote', { inputPath: REMOTE_URL, materializeSource: true }],
    ])(
      'deletes its copy of a %s source when the audio cannot be made',
      async (_name, params) => {
        world.fail('encode', 'Audio extraction failed');
        const job = createJob(params);

        await expect(run(job)).rejects.toThrow('Audio extraction failed');

        expectNothingStored();
        expect(world.filesLeft('audio', job.data.ingredientId)).toEqual([]);
      },
    );

    it("leaves the user's own Library video alone when a remote run fails", async () => {
      world.fail('encode', 'Audio extraction failed');
      const job = createJob({ inputPath: REMOTE_URL, materializeSource: true });
      const ownKey = `ingredients/videos/${job.data.ingredientId}`;
      world.store(ownKey, 'my own video');

      await expect(run(job)).rejects.toThrow('Audio extraction failed');

      expect(world.storedFiles()).toEqual({
        [ownKey]: 'my own video',
        [SOURCE.s3Key]: 'clip',
      });
    });

    it('keeps the original error when its copy cannot be deleted', async () => {
      world.fail('encode', 'Audio extraction failed');
      world.fail('delete', 'S3 unavailable');
      const job = createJob({ inputPath: YOUTUBE_URL });

      await expect(run(job)).rejects.toThrow('Audio extraction failed');

      expect(world.errors).toContain(
        `Failed to delete orphaned YouTube source ingredients/videos/${job.data.ingredientId}: S3 unavailable`,
      );
    });
  });

  it('asks for reference frames of the project source and returns them', async () => {
    const job = createVideoJob(JOB_TYPES.EXTRACT_REFERENCE_FRAMES, {
      inputPath: YOUTUBE_URL,
      timestamps: [10],
    });

    await expect(run(job)).resolves.toEqual({
      referenceFrames: {
        requested: {
          organizationId: 'org-1',
          projectId: job.data.ingredientId,
          sourceStorageKey: undefined,
          sourceUrl: YOUTUBE_URL,
          timestamps: [10],
        },
      },
      success: true,
    });
  });

  describe('hook remix', () => {
    const params = {
      duration: 4,
      inputPath: 'https://cdn.test/cta.mp4',
      s3Key: 'brand-1',
      videoPath: YOUTUBE_URL,
    };

    it('remixes the hook for the owner and returns the stored file', async () => {
      hookRemixResult = {
        duration: 12,
        height: 1920,
        s3Key: 'remixes/1.mp4',
        s3Url: 'https://cdn.test/remixes/1.mp4',
        size: 2048,
        success: true,
        width: 1080,
      };
      const job = createVideoJob(JOB_TYPES.HOOK_REMIX, params);

      await expect(run(job)).resolves.toEqual({
        duration: 12,
        height: 1920,
        outputPath: 'https://cdn.test/remixes/1.mp4',
        s3Key: 'remixes/1.mp4',
        size: 2048,
        success: true,
        width: 1080,
      });

      expect(hookRemixes).toEqual([
        {
          brandId: 'brand-1',
          ctaVideoUrl: 'https://cdn.test/cta.mp4',
          hookDurationSeconds: 4,
          jobId: job.data.ingredientId,
          organizationId: 'org-1',
          userId: 'user-1',
          youtubeUrl: YOUTUBE_URL,
        },
      ]);
    });

    it('reports a failed remix on the last attempt only', async () => {
      hookRemixResult = { error: 'ffprobe failed', success: false };

      await expect(
        run(createVideoJob(JOB_TYPES.HOOK_REMIX, params)),
      ).rejects.toThrow('ffprobe failed');
      expect(world.completions).toEqual([]);

      const last = createVideoJob(JOB_TYPES.HOOK_REMIX, params, {
        attemptsMade: 2,
      });
      await expect(run(last)).rejects.toThrow('ffprobe failed');
      expect(world.completions).toMatchObject([
        {
          error: 'ffprobe failed',
          ingredientId: last.data.ingredientId,
          status: 'failed',
        },
      ]);
    });
  });

  it.each(['extract-frames', 'get-video-metadata', 'UNKNOWN_JOB_TYPE'])(
    'fails a queued %s job without touching any file',
    async (name) => {
      const job = Object.assign(
        createVideoJob(JOB_TYPES.RESIZE_VIDEO, SOURCE),
        { name },
      );

      await expect(run(job)).rejects.toThrow(`Unknown video job type: ${name}`);

      expect(world.storedFiles()).toEqual({ [SOURCE.s3Key]: 'clip' });
    },
  );
});
