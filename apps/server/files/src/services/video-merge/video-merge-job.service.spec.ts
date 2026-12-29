import type {
  BeatAnalysisResult,
  FFmpegBeatDetectionService,
} from '@files/services/ffmpeg/services/ffmpeg-beat-detection.service';
import { VideoMergeJobService } from '@files/services/video-merge/video-merge-job.service';
import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import {
  createMediaWorld,
  createVideoJob,
  type MediaWorld,
} from '@files/shared/testing/media-world.testing';
import { VideoTransition } from '@genfeedai/contracts';
import { FILE_JOB_TYPES as JOB_TYPES } from '@genfeedai/contracts/queue';
import { asConfigService } from '@libs/config/config.mock';
import type { Job } from 'bullmq';
import sharp from 'sharp';

const ONE_GIGABYTE = 1024 * 1024 * 1024;
const LOGO_KEY = 'logos/brand-logo';
const LUT_KEY = 'brand-luts/org-1/brand-1/lut.cube';
const SOURCES = { sourceIds: ['one', 'two'] };
const END_CARD = {
  endCardBackgroundColor: '#112233',
  endCardDuration: 3,
  endCardStorageKey: LOGO_KEY,
};

const STEADY_BEAT: BeatAnalysisResult = {
  beatCount: 80,
  beatTimestamps: Array.from({ length: 80 }, (_, index) => 0.5 * index + 0.5),
  confidence: 0.9,
  downbeats: Array.from({ length: 20 }, (_, index) => 2 * index + 0.5),
  tempo: 120,
};

describe('VideoMergeJobService', () => {
  let world: MediaWorld;
  let beat: BeatAnalysisResult | Error;

  const createService = (isAuthorizedMediaDeliveryEnabled = false) => {
    const { ffmpeg, logger, redis, s3, websocket } = world.services;
    return new VideoMergeJobService(
      ffmpeg,
      s3,
      websocket,
      redis,
      logger,
      asConfigService({ isAuthorizedMediaDeliveryEnabled }),
      {
        analyzeBeat: async () => {
          if (beat instanceof Error) throw beat;
          return beat;
        },
      } as unknown as FFmpegBeatDetectionService,
    );
  };
  const createJob = (
    params: VideoJobData['params'] = {},
    data?: Partial<VideoJobData>,
  ) =>
    createVideoJob(JOB_TYPES.MERGE_VIDEOS, { ...SOURCES, ...params }, { data });
  const keyOf = (job: Job<VideoJobData>) =>
    `ingredients/videos/${job.data.ingredientId}`;
  /** The merged video a job stored for its own ingredient. */
  const output = (job: Job<VideoJobData>) => world.storedFiles()[keyOf(job)];
  const filesLeft = (job: Job<VideoJobData>) =>
    world.filesLeft('merge', job.data.ingredientId);
  const taskUpdates = () =>
    world.published.map(({ channel, message }) => {
      expect(channel).toBe('background-task-update');
      return message as { status: string };
    });

  beforeEach(async () => {
    world = createMediaWorld();
    beat = STEADY_BEAT;
    world.store('ingredients/videos/one', 'one');
    world.store('ingredients/videos/two', 'two');
    world.store('ingredients/audio/song', 'song');
    world.store(LUT_KEY, 'warm.cube');
    // A transparent logo, as brand kits store them.
    world.store(
      LOGO_KEY,
      await sharp({
        create: {
          background: { alpha: 0, b: 0, g: 0, r: 0 },
          channels: 4,
          height: 20,
          width: 40,
        },
      })
        .png()
        .toBuffer(),
    );
  });

  afterEach(() => {
    world.removeTempDirectories();
  });

  it('joins the clips in order, stores the result and describes it', async () => {
    const job = createJob();
    const key = keyOf(job);

    const result = await createService().process(job);

    expect(output(job)).toBe('merge(one + two)');
    expect(world.storedType(key)).toBe('video/mp4');
    expect(result).toEqual({
      duration: 6,
      height: 64,
      isBeatSynced: false,
      outputPath: expect.stringMatching(
        new RegExp(`merge/${job.data.ingredientId}/merged\\.mp4$`),
      ),
      s3Key: key,
      size: 'merge(one + two)'.length,
      success: true,
      url: `https://cdn.test/${key}`,
      width: 64,
    });
    expect(filesLeft(job)).toEqual(['merged.mp4']);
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
  });

  it('keeps the background task of the user up to date', async () => {
    const job = createJob();

    await createService().process(job);

    const updates = taskUpdates();
    expect(updates[0]).toMatchObject({ progress: 0, status: 'processing' });
    expect(updates.at(-1)).toMatchObject({
      activityId: job.data.ingredientId,
      progress: 100,
      resultId: job.data.ingredientId,
      resultType: 'VIDEO',
      room: 'room-1',
      status: 'completed',
      taskId: String(job.id),
      userId: 'user-1',
    });
  });

  it('keeps no background task for a merge without a user', async () => {
    const job = createJob({}, { userId: '' });

    await createService().process(job);

    expect(output(job)).toBe('merge(one + two)');
    expect(world.published).toEqual([]);
  });

  it('keeps nothing on disk when the caller reads the stored copy', async () => {
    world.store('ingredients/videos/nested/three.webm', 'three');
    const job = createJob({
      isPersistedOutputOnly: true,
      sourceStorageKeys: [
        'ingredients/videos/nested/three.webm',
        'ingredients/videos/one',
      ],
    });

    const result = await createService().process(job);

    expect(output(job)).toBe('merge(three + one)');
    expect(result.outputPath).toBeUndefined();
    expect(filesLeft(job)).toEqual([]);
  });

  it('stores nothing and reports the error when the merge fails', async () => {
    const job = createJob();
    world.fail('encode', 'Merge failed');

    await expect(createService().process(job)).rejects.toThrow('Merge failed');

    expect(output(job)).toBeUndefined();
    expect(filesLeft(job)).toEqual([]);
    expect(world.noticesOf('success')).toEqual([]);
    expect(world.noticesOf('error')).toEqual([
      {
        kind: 'error',
        message: 'Merge failed',
        path: job.data.metadata.websocketUrl,
        room: 'room-1',
        userId: 'user-1',
      },
    ]);
    expect(taskUpdates().at(-1)).toMatchObject({
      error: 'Merge failed',
      status: 'failed',
    });
  });

  it.each([
    ['no clips', { sourceIds: [] }, 'at least one source'],
    [
      'fewer keys than clips',
      { sourceStorageKeys: ['ingredients/videos/one'] },
      'must match the ordered source IDs',
    ],
  ])('refuses a merge with %s', async (_name, params, message) => {
    await expect(createService().process(createJob(params))).rejects.toThrow(
      message,
    );
  });

  it('mutes the clips when asked', async () => {
    const job = createJob({ isMuteVideoAudio: true });

    await createService().process(job);

    expect(output(job)).toBe('merge(one + two, muted)');
  });

  it.each([
    [{ transitionDuration: 1 }, 'merge(one + two, fade 1s)'],
    [{ isMuteVideoAudio: true }, 'merge(one + two, fade 0.5s, muted)'],
  ])('joins the clips with a transition: %o', async (params, stored) => {
    const job = createJob({ transition: VideoTransition.FADE, ...params });

    await createService().process(job);

    expect(output(job)).toBe(stored);
  });

  it('joins the clips directly when the transition is none', async () => {
    const job = createJob({ transition: VideoTransition.NONE });

    await createService().process(job);

    expect(output(job)).toBe('merge(one + two)');
  });

  describe('music and resize', () => {
    it('adds the music, then resizes, and keeps only the final file', async () => {
      const job = createJob({
        height: 1920,
        isMuteVideoAudio: true,
        isResizeEnabled: true,
        music: 'song',
        musicVolume: 0.1,
        width: 1080,
      });

      const result = await createService().process(job);

      expect(output(job)).toBe(
        'portrait(merge(one + two, music=song, volume=0.1, muted), 1080x1920)',
      );
      expect(result.outputPath).toMatch(/resized\.mp4$/);
      expect(filesLeft(job)).toEqual(['resized.mp4']);
      expect(world.noticesOf('progress').map(({ message }) => message)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            currentStepLabel: 'Merging videos with music',
            percent: 62.5,
            step: 'merging',
            stepProgress: 50,
            totalSteps: 5,
          }),
        ]),
      );
    });

    it('joins the clips without music when the track cannot be read', async () => {
      const job = createJob({ music: 'missing-song' });

      await createService().process(job);

      expect(output(job)).toBe('merge(one + two)');
      expect(world.errors).toEqual([
        'Failed to download music file: No stored object ingredients/audio/missing-song',
      ]);
    });
  });

  describe('beat sync', () => {
    const params = { isBeatSyncEnabled: true, music: 'song' };
    const asTheyAre = 'merge(one + two, music=song, volume=0.05)';

    beforeEach(() => {
      world.probes.set('one', { duration: '6.2' });
      world.probes.set('two', { duration: '6.2' });
    });

    it('trims each clip so the cuts land on the beat', async () => {
      const job = createJob(params);

      const result = await createService().process(job);

      // 6.2 s clips on a 0.5 s grid: cuts at 6.0 s and 12.0 s.
      expect(output(job)).toBe(
        'merge(trim(one, 6s from 0s) + trim(two, 6s from 0s), music=song, volume=0.05)',
      );
      expect(result.isBeatSynced).toBe(true);
      expect(filesLeft(job)).toEqual(['merged.mp4']);
    });

    it('leaves a clip alone when it already ends on a beat', async () => {
      world.probes.set('one', { duration: '6' });
      world.probes.set('two', { duration: '6' });
      const job = createJob(params);

      const result = await createService().process(job);

      expect(output(job)).toBe(asTheyAre);
      expect(result.isBeatSynced).toBe(true);
    });

    it.each([
      ['the music has no steady beat', { ...STEADY_BEAT, confidence: 0.1 }],
      ['the analysis fails', new Error('ffmpeg exited with code 1')],
    ])('joins the clips as they are when %s', async (_name, analysis) => {
      beat = analysis;
      const job = createJob(params);

      const result = await createService().process(job);

      expect(output(job)).toBe(asTheyAre);
      expect(result.isBeatSynced).toBe(false);
    });

    it('trims nothing unless the job asks for beat sync', async () => {
      const job = createJob({ music: 'song' });

      const result = await createService().process(job);

      expect(output(job)).toBe(asTheyAre);
      expect(result.isBeatSynced).toBe(false);
    });

    it('trims nothing when there is no music to cut to', async () => {
      const job = createJob({ isBeatSyncEnabled: true });

      const result = await createService().process(job);

      expect(output(job)).toBe('merge(one + two)');
      expect(result.isBeatSynced).toBe(false);
    });
  });

  describe('brand look', () => {
    it('closes the video with a card that fits its frame', async () => {
      world.probes.set('merge(one + two)', { height: 48, width: 65 });
      const job = createJob(END_CARD);

      await createService().process(job);

      expect(output(job)).toBe('end-card(merge(one + two), 3s)');
      expect(filesLeft(job)).toEqual(['with-end-card.mp4']);
      // The transparent 40x20 logo became an opaque card at the video's size,
      // rounded down to the even numbers the encoder needs.
      const [card] = world.endCards;
      await expect(sharp(card).metadata()).resolves.toMatchObject({
        hasAlpha: false,
        height: 48,
        width: 64,
      });
      const pixels = await sharp(card).raw().toBuffer();
      expect([...pixels.subarray(0, 3)]).toEqual([0x11, 0x22, 0x33]);
    });

    it('grades the merged video before the end card', async () => {
      const job = createJob({ ...END_CARD, lutStorageKey: LUT_KEY });

      await createService().process(job);

      expect(output(job)).toBe(
        'end-card(graded(merge(one + two), warm.cube), 3s)',
      );
      expect(filesLeft(job)).toEqual(['with-end-card.mp4']);
    });

    it('delivers the graded file when there is no end card', async () => {
      const job = createJob({ lutStorageKey: LUT_KEY });

      await createService().process(job);

      expect(output(job)).toBe('graded(merge(one + two), warm.cube)');
      expect(filesLeft(job)).toEqual(['graded.mp4']);
    });

    it.each([
      ['card', { ...END_CARD, endCardStorageKey: 'logos/gone' }, 'logos/gone'],
      ['LUT', { lutStorageKey: 'brand-luts/gone.cube' }, 'gone.cube'],
    ])(
      'delivers nothing when the brand %s cannot be read',
      async (_name, params, message) => {
        const job = createJob(params);

        await expect(createService().process(job)).rejects.toThrow(message);

        expect(output(job)).toBeUndefined();
        expect(filesLeft(job)).toEqual([]);
        expect(world.noticesOf('error')).toHaveLength(1);
      },
    );

    it.each(['red', '#12', '#112233; drawtext', undefined])(
      'refuses a card background of %s',
      async (endCardBackgroundColor) => {
        const job = createJob({ ...END_CARD, endCardBackgroundColor });

        await expect(createService().process(job)).rejects.toThrow(
          'background color',
        );

        expect(output(job)).toBeUndefined();
        expect(world.endCards).toEqual([]);
      },
    );
  });

  it.each(['ingredients/videos/../secret', 'ingredients/audios/secret.wav'])(
    'refuses to read %s as a clip',
    async (key) => {
      world.store(key, 'secret');
      const job = createJob({
        sourceStorageKeys: [key, 'ingredients/videos/two'],
      });

      await expect(createService().process(job)).rejects.toThrow(
        /key|storage/i,
      );

      expect(output(job)).toBeUndefined();
    },
  );

  describe('authorized media delivery', () => {
    const videoKey = 'ingredients/videos/clip %2F?#.mp4';
    const musicKey = 'ingredients/musics/track %2F?#.wav';
    const params = {
      music: 'song',
      musicStorageKey: musicKey,
      sourceIds: ['one'],
      sourceStorageKeys: [videoKey],
    };

    beforeEach(() => {
      world.store(videoKey, 'private clip');
      world.store(musicKey, 'private song');
    });

    it('reads exact stored keys through short-lived links and stores under a random name', async () => {
      const job = createJob(params);

      const { s3Key = '' } = await createService(true).process(job);

      expect(s3Key).toMatch(/^ingredients\/videos\/[a-f0-9-]{36}$/);
      expect(output(job)).toBeUndefined();
      expect(world.storedFiles()[s3Key]).toBe(
        'merge(private clip, music=private song, volume=0.05)',
      );
      expect(world.fetched).toEqual(
        [videoKey, musicKey].map((key) => ({
          maxBytes: ONE_GIGABYTE,
          url: `https://signed.test/${encodeURIComponent(key)}?expires=300`,
        })),
      );
    });

    it('returns the key the file was really stored under', async () => {
      world.storedAs = 'ingredients/videos/actual-merged-object';

      const result = await createService(true).process(createJob(params));

      expect(result).toMatchObject({
        s3Key: 'ingredients/videos/actual-merged-object',
        url: 'https://cdn.test/ingredients/videos/actual-merged-object',
      });
      expect(world.noticesOf('success')).toMatchObject([
        { message: { s3Key: 'ingredients/videos/actual-merged-object' } },
      ]);
    });

    it.each([
      [
        'the clips have no stored keys',
        { sourceStorageKeys: undefined },
        'canonical source storage keys',
      ],
      [
        'the music has no stored key',
        { musicStorageKey: undefined },
        'canonical music storage key',
      ],
      [
        'the music key is not audio',
        { musicStorageKey: 'ingredients/videos/one' },
        'audio storage key',
      ],
    ])('stores nothing when %s', async (_name, change, message) => {
      const before = world.storedFiles();

      await expect(
        createService(true).process(createJob({ ...params, ...change })),
      ).rejects.toThrow(message);

      expect(world.storedFiles()).toEqual(before);
    });

    it.each([
      'ingredients/videos/../secret',
      'ingredients/audios/foreign.wav',
      'ingredients/videos/bad\\key.mp4',
    ])('fetches nothing for the clip key %s', async (key) => {
      world.store(key, 'secret');

      await expect(
        createService(true).process(
          createJob({ ...params, sourceStorageKeys: [key] }),
        ),
      ).rejects.toThrow(/key|storage/i);

      expect(world.fetched).toEqual([]);
    });
  });
});
