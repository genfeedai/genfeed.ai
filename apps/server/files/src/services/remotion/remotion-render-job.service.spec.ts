import { readFileSync, writeFileSync } from 'node:fs';
import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { BRANDED_AVATAR_RENDER_FIXTURE } from '@files/services/remotion/fixtures/branded-avatar.fixture';
import { RemotionRenderJobService } from '@files/services/remotion/remotion-render-job.service';
import {
  EditorRenderCancelledError,
  type RemotionRendererService,
} from '@files/services/remotion/remotion-renderer.service';
import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import {
  createMediaWorld,
  createVideoJob,
  type MediaWorld,
} from '@files/shared/testing/media-world.testing';
import {
  EDITOR_RENDER_PUBLIC_MESSAGES,
  EDITOR_RENDERER_VERSION,
  type IEditorRenderCorrelation,
  type IEditorRenderJobParams,
} from '@genfeedai/contracts/interfaces';
import { FILE_JOB_TYPES as JOB_TYPES } from '@genfeedai/contracts/queue';
import { asConfigService } from '@libs/config/config.mock';
import type { Job } from 'bullmq';

const CORRELATION: IEditorRenderCorrelation = {
  ingredientId: 'output-123',
  jobId: 'job-123',
  metadataId: 'metadata-123',
  projectId: 'project-123',
  room: 'user-room',
  userId: 'auth-user',
};
const SOURCE_KEY = 'ingredients/videos/raw%2Fsource?#.mp4';
const SIGNED_URL = `https://signed.test/${encodeURIComponent(SOURCE_KEY)}?expires=900`;

/** ffprobe and signal analysis of a file that matches the fixture's settings. */
const CLEAN_INSPECTION = {
  decodeOk: true,
  detectLog: '',
  endFrameSsim: null,
  loudnessLog: null,
  probeJson: JSON.stringify({
    format: { duration: '10' },
    streams: [
      {
        avg_frame_rate: '30/1',
        codec_type: 'video',
        height: 1920,
        width: 1080,
      },
    ],
  }),
};

describe('RemotionRenderJobService', () => {
  let world: MediaWorld;
  /** The compositions the renderer was given. */
  let rendered: IEditorRenderJobParams[];
  let renderError: Error | undefined;
  let isInspectionAvailable: boolean;
  let savedProgress: unknown[];

  const createService = (isAuthorizedMediaDeliveryEnabled = false) => {
    const { completions, ffmpeg, logger, s3, websocket } = world.services;
    return new RemotionRenderJobService(
      asConfigService({
        ingredientsEndpoint: 'https://cdn.example.com',
        isAuthorizedMediaDeliveryEnabled,
      }),
      Object.assign(ffmpeg, {
        hasAudioStream: async () => true,
        normalizeAudioLoudness: async (input, output, options) => {
          writeFileSync(
            output,
            `levelled(${readFileSync(input, 'utf8')}, isMixPreserved=${options?.isMixPreserved})`,
          );
        },
        inspectVideoQa: async () => {
          if (!isInspectionAvailable) throw new Error('no ffprobe');
          return CLEAN_INSPECTION;
        },
      } satisfies Partial<FFmpegService>),
      {
        render: async (
          params: IEditorRenderJobParams,
          outputPath: string,
          onProgress: (progress: number) => void,
        ) => {
          rendered.push(params);
          onProgress(0.5);
          writeFileSync(outputPath, 'composition');
          if (renderError) throw renderError;
        },
      } as unknown as RemotionRendererService,
      s3,
      websocket,
      completions,
      logger,
    );
  };

  const createJob = (
    params: VideoJobData['params'] = {},
    attemptsMade = 0,
  ): Job<VideoJobData> =>
    Object.assign(
      createVideoJob(
        JOB_TYPES.RENDER_EDITOR_COMPOSITION,
        {
          ...structuredClone(BRANDED_AVATAR_RENDER_FIXTURE),
          editorRender: CORRELATION,
          ...params,
        } as VideoJobData['params'],
        { attemptsMade },
      ),
      {
        opts: { attempts: 2 },
        updateProgress: async (progress: unknown) => {
          savedProgress.push(progress);
        },
      },
    );
  const keyOf = (job: Job<VideoJobData>) =>
    `ingredients/videos/${job.data.ingredientId}`;
  const filesLeft = (job: Job<VideoJobData>) =>
    world.filesLeft('editor-render', `${job.data.ingredientId}-${job.id}`);
  /** Stored keys for every clip of the fixture, as the API resolves them. */
  const editorSourceStorageKeys = Object.fromEntries(
    BRANDED_AVATAR_RENDER_FIXTURE.assetManifest.map(({ clipId }) => [
      clipId,
      SOURCE_KEY,
    ]),
  );

  beforeEach(() => {
    world = createMediaWorld();
    rendered = [];
    renderError = undefined;
    isInspectionAvailable = true;
    savedProgress = [];
  });

  afterEach(() => {
    world.removeTempDirectories();
  });

  it('stores the rendered video and returns what the project needs to know', async () => {
    const job = createJob();
    const key = keyOf(job);

    const result = await createService().process(job);

    expect(world.storedFiles()).toEqual({ [key]: 'composition' });
    expect(world.storedType(key)).toBe('video/mp4');
    expect(result).toEqual({
      durationFrames: 300,
      durationSeconds: 10,
      fps: 30,
      height: 1920,
      qualityAssessment: {
        checkedAt: expect.any(String),
        report: expect.objectContaining({ durationSeconds: 10, passed: true }),
        state: 'evaluated',
      },
      rendererVersion: EDITOR_RENDERER_VERSION,
      s3Key: key,
      size: 'composition'.length,
      success: true,
      url: `https://cdn.test/${key}`,
      width: 1080,
    });
    expect(filesLeft(job)).toEqual([]);
  });

  it('levels the soundtrack when the job asks for it, and keeps its mix', async () => {
    const job = createJob({ isLoudnormEnabled: true, isMixPreserved: true });

    const result = await createService().process(job);

    const film = 'levelled(composition, isMixPreserved=true)';
    expect(world.storedFiles()).toEqual({ [keyOf(job)]: film });
    expect(result.size).toBe(film.length);
    expect(filesLeft(job)).toEqual([]);
  });

  it('reports progress and the finished file to the browser and to the API', async () => {
    const job = createJob();
    const key = keyOf(job);

    const result = await createService().process(job);

    expect(savedProgress).toEqual([50]);
    expect(world.noticesOf('progress')).toMatchObject([
      { message: { percent: 50 }, room: 'room-1', userId: 'user-1' },
    ]);
    expect(world.noticesOf('success')).toMatchObject([
      {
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
    expect(world.completions).toEqual([
      {
        editorRender: CORRELATION,
        ingredientId: job.data.ingredientId,
        organizationId: 'org-1',
        result,
        status: 'completed',
        timestamp: expect.any(String),
        userId: 'user-1',
      },
    ]);
  });

  it('tells nobody about a render whose caller polls the job', async () => {
    const job = createJob({ isPersistedOutputOnly: true });

    await expect(createService().process(job)).resolves.toMatchObject({
      s3Key: keyOf(job),
      success: true,
    });

    expect(savedProgress).toEqual([50]);
    expect(world.noticesOf('progress')).toEqual([]);
    expect(world.noticesOf('success')).toEqual([]);
    expect(world.completions).toEqual([]);
  });

  it('delivers a render that could not be inspected, marked as unassessed', async () => {
    isInspectionAvailable = false;

    const result = await createService().process(createJob());

    expect(result).toMatchObject({
      qualityAssessment: {
        reason: 'signal_inspection_unavailable',
        state: 'unavailable',
      },
      success: true,
    });
  });

  it('fails a finished render whose event was not stored, so it runs again', async () => {
    world.fail('completion queue', 'Redis is down');

    await expect(createService().process(createJob())).rejects.toThrow(
      'Redis is down',
    );
  });

  it('says nothing about a failure that will be retried', async () => {
    renderError = new Error('renderer failed');
    const job = createJob();

    await expect(createService().process(job)).rejects.toThrow(
      'renderer failed',
    );

    expect(world.noticesOf('error')).toEqual([]);
    expect(world.completions).toEqual([]);
    expect(filesLeft(job)).toEqual([]);
  });

  it('reports the failure of the last attempt in words for the user', async () => {
    renderError = new Error('renderer failed');
    const job = createJob({}, 1);

    await expect(createService().process(job)).rejects.toThrow(
      'renderer failed',
    );

    expect(world.storedFiles()).toEqual({});
    expect(filesLeft(job)).toEqual([]);
    expect(world.noticesOf('error')).toMatchObject([
      { message: EDITOR_RENDER_PUBLIC_MESSAGES.renderer_failed },
    ]);
    expect(world.completions).toMatchObject([
      {
        editorRender: CORRELATION,
        error: EDITOR_RENDER_PUBLIC_MESSAGES.renderer_failed,
        ingredientId: job.data.ingredientId,
        status: 'failed',
        terminalAttempt: 2,
        terminalReason: 'renderer_failed',
      },
    ]);
  });

  it('leaves no unhandled rejection while it removes the files of a failed render', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    renderError = new Error('renderer failed');

    try {
      await expect(createService().process(createJob())).rejects.toThrow(
        'renderer failed',
      );
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('ends a render cancelled half way at once, without a retry', async () => {
    renderError = new EditorRenderCancelledError();

    await expect(createService().process(createJob())).rejects.toMatchObject({
      name: 'UnrecoverableError',
    });

    expect(world.completions).toMatchObject([
      { status: 'failed', terminalAttempt: 1, terminalReason: 'cancelled' },
    ]);
  });

  it('does not start a render that was cancelled in the queue', async () => {
    const job = createJob({
      editorRender: {
        ...CORRELATION,
        cancelRequestedAt: '2026-01-01T00:00:00.000Z',
      },
    });

    await expect(createService().process(job)).rejects.toMatchObject({
      name: 'UnrecoverableError',
    });

    expect(rendered).toEqual([]);
    expect(world.completions).toMatchObject([{ terminalReason: 'cancelled' }]);
  });

  it('refuses an asset from another origin before it renders', async () => {
    const [avatar, ...others] = BRANDED_AVATAR_RENDER_FIXTURE.assetManifest;
    const job = createJob({
      assetManifest: [
        { ...avatar, ingredientUrl: 'https://attacker.example/video.mp4' },
        ...others,
      ],
    });

    await expect(createService().process(job)).rejects.toMatchObject({
      message: expect.stringContaining('asset origin is not approved'),
      name: 'UnrecoverableError',
    });

    expect(rendered).toEqual([]);
    expect(world.completions).toMatchObject([
      { status: 'failed', terminalReason: 'asset_unavailable' },
    ]);
  });

  describe('authorized media delivery', () => {
    it('stores under a random name and reports the key the file really has', async () => {
      const service = createService(true);

      const { s3Key } = await service.process(
        createJob({ editorSourceStorageKeys }),
      );
      expect(s3Key).toMatch(/^ingredients\/videos\/[a-f0-9-]{36}$/);

      world.storedAs = 'ingredients/videos/actual-render-object';
      const renamed = await service.process(
        createJob({ editorSourceStorageKeys }),
      );
      expect(renamed.s3Key).toBe(world.storedAs);
      expect(world.noticesOf('success').at(-1)).toMatchObject({
        message: { s3Key: world.storedAs },
      });
    });

    it('renders from fresh links that are never written to the queued job', async () => {
      const job = createJob({ editorSourceStorageKeys });
      const queued = structuredClone(job.data);

      await createService(true).process(job);

      const [{ assetManifest, snapshot }] = rendered;
      expect(assetManifest.map((asset) => asset.ingredientUrl)).toEqual([
        SIGNED_URL,
        SIGNED_URL,
        SIGNED_URL,
      ]);
      expect(
        snapshot.tracks.map((track) =>
          track.clips.map((clip) => clip.ingredientUrl),
        ),
      ).toEqual([[SIGNED_URL], [SIGNED_URL], ['', ''], [SIGNED_URL]]);
      expect(job.data).toEqual(queued);
    });

    it('neither renders nor stores a source without a stored key', async () => {
      await expect(createService(true).process(createJob())).rejects.toThrow(
        'canonical stored key',
      );

      expect(rendered).toEqual([]);
      expect(world.storedFiles()).toEqual({});
    });
  });
});
