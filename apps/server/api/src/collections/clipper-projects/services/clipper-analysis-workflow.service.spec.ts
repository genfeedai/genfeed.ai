import {
  createClipperWorld,
  ORG,
  OTHER_ORG,
  USER,
} from '@api/collections/clipper-projects/services/clipper.world.testing';
import { ClipperAnalysisWorkflowService } from '@api/collections/clipper-projects/services/clipper-analysis-workflow.service';
import { ClipperHighlightDetector } from '@api/collections/clipper-projects/services/clipper-highlight-detector.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { PublicClipperToolStoreService } from '@api/services/public-clipper-tool/public-clipper-tool-store.service';
import type { WhisperService } from '@api/services/whisper/whisper.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { asConfigService } from '@libs/config/config.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';

vi.unmock('@genfeedai/prisma');

const YOUTUBE_URL = 'https://www.youtube.com/watch?v=abc123def45';
const PUBLIC_PROJECT = 'public-youtube-clipper-session-abc';

const source = (values: Row = {}) => ({
  fingerprint: 'sha256:source',
  flow: 'review',
  kind: 'youtube',
  maxRetries: 3,
  retryCount: 0,
  schemaVersion: 1,
  status: 'queued',
  updatedAt: '2026-10-10T00:00:00.000Z',
  ...values,
});

const upload = (contentType: string, storageKey?: string) =>
  source({
    artifact: {
      contentType,
      mediaUrl: 'https://cdn.test/ingredients/upload-1',
      ...(storageKey ? { storageKey } : {}),
    },
    contentType,
    ingredientId: 'upload-1',
    kind: 'upload',
  });

const job = (values: Row = {}) => ({
  language: 'en',
  maxClips: 3,
  minViralityScore: 50,
  orgId: ORG,
  projectId: 'project-1',
  source: source(),
  userId: USER,
  youtubeUrl: YOUTUBE_URL,
  ...values,
});

const TRANSCRIPTION = {
  duration: 60,
  language: 'en',
  segments: [
    { end: 5, start: 0, text: 'Before the clip.' },
    { end: 14, start: 10, text: 'Um, we ship on Fridays.' },
    { end: 19, start: 15, text: 'No exceptions.' },
  ],
  srt: '1\n00:00:00,000 --> 00:00:05,000\nBefore the clip.',
  text: 'Before the clip. Um, we ship on Fridays. No exceptions.',
};

const found = (title: string, score: number) => ({
  clip_type: 'hook',
  end_time: 24,
  start_time: 6,
  summary: 'Why this clip works',
  tags: [],
  title,
  virality_score: score,
});

const FRAMES = {
  candidates: [
    {
      diagnostics: [],
      id: 'frame-1',
      status: 'available',
      storageKey: 'organizations/org-1/clips/frame-1.jpg',
      timestampSeconds: 15,
    },
  ],
  diagnostics: [],
  schemaVersion: 1,
  selectedCandidateId: null,
  status: 'ready',
};

function setup(config: Row = {}) {
  const world = createClipperWorld();
  world.addProject('project-1', { config: { source: source() } });

  /** What reached the files service, and what each of its jobs answers. */
  const files = {
    audio: {
      result: { url: 'https://cdn.test/audio.mp3' },
      state: 'completed',
    } as Row,
    frames: {
      result: { referenceFrames: FRAMES },
      state: 'completed',
    } as Row,
    isJobIdMissing: false,
    requests: [] as Row[],
    signed: [] as string[],
  };
  const llm = {
    highlights: [found('Ship on Fridays', 90), found('Too weak', 20)],
    requests: [] as Row[],
  };
  const http = {
    get: (url: string) =>
      of({
        data: url.endsWith('/video-to-audio') ? files.audio : files.frames,
      }),
    post: (url: string, body: Row) => {
      if (url.includes('openrouter')) {
        llm.requests.push(body);
        const content = JSON.stringify({ highlights: llm.highlights });
        return of({ data: { choices: [{ message: { content } }] } });
      }
      files.requests.push(body);
      return of({
        data: files.isJobIdMissing ? {} : { jobId: String(body.type) },
      });
    },
  } as unknown as HttpService;
  const speech = { transcription: TRANSCRIPTION };
  const transcribed: string[][] = [];
  const publicPatches: Array<[string, Row]> = [];
  const settings = asConfigService({
    get: (key: string) =>
      (
        ({
          GENFEEDAI_MICROSERVICES_FILES_URL: 'https://files.test',
          OPENROUTER_API_KEY: 'key',
          ...config,
        }) as Row
      )[key] as string,
    isAuthorizedMediaDeliveryEnabled: config.isAuthorized === true,
    isDevelopment: config.isDevelopment === true,
  });

  new ClipperAnalysisWorkflowService(
    world.logger,
    world.projects,
    {
      transcribeUrl: async (url: string, language: string) => {
        transcribed.push([url, language]);
        return speech.transcription;
      },
    } as unknown as WhisperService,
    http,
    settings,
    new ClipperHighlightDetector(world.logger, http, settings),
    {
      patchByWorkerProjectId: async (projectId: string, patch: Row) => {
        publicPatches.push([projectId, patch]);
      },
    } as unknown as PublicClipperToolStoreService,
    world.runner,
    {
      getPresignedDownloadUrlForObjectKey: async (key: string) => {
        files.signed.push(key);
        return `https://storage.test/${key}?signature=abc`;
      },
    } as unknown as FilesClientService,
    world.prisma,
  ).onModuleInit();

  const step = async (name: string, input: Row) =>
    (await world.run(`clipper.analysis.${name}`, input)) as Row;
  const prepare = (values: Row = {}) =>
    step('prepare-source', { job: job(values) });
  const highlight = async (values: Row = {}) => {
    const prepared = await prepare(values);
    const transcript = await step('transcribe', { prepared });
    return step('detect-highlights', { transcribed: transcript });
  };
  const analyze = async (values: Row = {}) => {
    const highlighted = await highlight(values);
    const referenced = await step('extract-reference-frames', {
      highlighted,
    });
    return step('persist', { referenced });
  };

  return {
    ...world,
    analyze,
    fail: (values: Row = {}, workflowError = 'Highlights unavailable') =>
      step('fail', { job: job(values), workflowError }),
    files,
    highlight,
    llm,
    prepare,
    publicPatches,
    speech,
    step,
    transcribed,
  };
}

const config = (world: ReturnType<typeof setup>) =>
  world.project().config as Row;

describe('ClipperAnalysisWorkflowService', () => {
  describe('analyzing a video', () => {
    it('stores the transcript, the strong highlights and their frames', async () => {
      const world = setup();

      await world.analyze();

      expect(world.project()).toMatchObject({
        config: {
          analysisTranscription: {
            requestedLanguage: 'en',
            sourceFingerprint: 'sha256:source',
          },
          highlights: [
            {
              id: expect.any(String),
              script: 'We ship on Fridays. No exceptions.',
              summary: 'Why this clip works',
              title: 'Ship on Fridays',
            },
          ],
          referenceFrames: { status: 'ready' },
          source: { failure: null, status: 'completed' },
          transcriptSegments: TRANSCRIPTION.segments,
          transcriptSrt: TRANSCRIPTION.srt,
          transcriptText: TRANSCRIPTION.text,
        },
        progress: 100,
        status: 'analyzed',
      });
      expect((config(world).highlights as Row[]).length).toBe(1);
      expect(world.transcribed).toEqual([['https://cdn.test/audio.mp3', 'en']]);
    });

    it('asks for audio and frames on behalf of the project owner', async () => {
      const world = setup();

      await world.analyze();

      expect(world.files.requests).toEqual([
        {
          id: 'clip-audio-project-1',
          ingredientId: 'project-1',
          organizationId: ORG,
          params: { inputPath: YOUTUBE_URL, materializeSource: true },
          type: 'video-to-audio',
          userId: USER,
        },
        {
          id: 'clipper-reference-frames-project-1',
          ingredientId: 'project-1',
          organizationId: ORG,
          params: { inputPath: YOUTUBE_URL, timestamps: [15] },
          type: 'extract-reference-frames',
          userId: USER,
        },
      ]);
    });

    it('keeps the YouTube link and records the stored copy', async () => {
      const world = setup();
      world.project().config = {
        source: source(),
        sourceVideoUrl: YOUTUBE_URL,
      };
      world.files.audio = {
        result: {
          sourceDurationSeconds: 25,
          sourceS3Key: 'videos/source.mp4',
          sourceUrl: 'https://cdn.test/source.mp4',
          url: 'https://cdn.test/audio.mp3',
        },
        state: 'completed',
      };

      await world.analyze();

      expect(config(world)).toMatchObject({
        source: {
          artifact: {
            mediaUrl: 'https://cdn.test/source.mp4',
            storageKey: 'videos/source.mp4',
          },
          durationSeconds: 25,
        },
        sourceVideoS3Key: 'videos/source.mp4',
        sourceVideoUrl: YOUTUBE_URL,
      });
      expect(world.files.requests[1]?.params).toEqual({
        s3Key: 'videos/source.mp4',
        timestamps: [15],
      });
    });

    it('keys the copy of a shared Library video by the project', async () => {
      const world = setup();
      const url = 'https://media.argil.test/videos/library-video.mp4';
      world.files.audio = {
        result: {
          sourceUrl: 'https://cdn.test/copy.mp4',
          url: 'https://cdn.test/audio.mp3',
        },
        state: 'completed',
      };

      await world.prepare({
        source: source({
          artifact: { contentType: 'video/mp4', mediaUrl: url },
          contentType: 'video/mp4',
          ingredientId: 'library-video-1',
          kind: 'library',
        }),
        youtubeUrl: url,
      });

      expect(world.files.requests[0]).toMatchObject({
        ingredientId: 'project-1',
        params: { inputPath: url, materializeSource: true },
      });
      expect(config(world).sourceVideoUrl).toBe('https://cdn.test/copy.mp4');
    });

    it('passes the length limit of a free public run to the files service', async () => {
      const world = setup();

      await world.prepare({ maxSourceDurationSeconds: 3600 });

      expect(world.files.requests[0]?.params).toEqual({
        inputPath: YOUTUBE_URL,
        materializeSource: true,
        maxDurationSeconds: 3600,
      });
    });

    it('reads an uploaded audio file by its storage key', async () => {
      const world = setup();

      await world.analyze({ source: upload('audio/mpeg', 'voices/upload-1') });

      expect(world.files.requests).toEqual([
        expect.objectContaining({
          ingredientId: 'upload-1',
          params: { s3Key: 'voices/upload-1' },
          type: 'video-to-audio',
        }),
      ]);
      expect(config(world).referenceFrames).toMatchObject({
        diagnostics: [{ code: 'clip_reference_audio_source' }],
        status: 'unavailable',
      });
    });

    it('transcribes remote audio without a stored copy from its URL', async () => {
      const world = setup();

      await world.prepare({ source: upload('audio/mpeg') });

      expect(world.files.requests).toEqual([]);
      await expect(
        world.prepare({ source: upload('audio/mpeg') }),
      ).resolves.toMatchObject({
        audioUrl: 'https://cdn.test/ingredients/upload-1',
      });
    });

    it.each([
      [true, 'https://storage.test/audio/project-1.mp3?signature=abc'],
      [false, 'https://cdn.test/audio/project-1.mp3'],
    ])(
      'signs the extracted audio only under authorized delivery (%s)',
      async (isAuthorized, audioUrl) => {
        const world = setup({ isAuthorized });
        world.files.audio = {
          result: {
            s3Key: 'audio/project-1.mp3',
            url: 'https://cdn.test/audio/project-1.mp3',
          },
          state: 'completed',
        };

        await expect(
          world.prepare({ source: upload('video/mp4', 'videos/upload-1') }),
        ).resolves.toMatchObject({ audioUrl });

        expect(world.files.signed).toEqual(
          isAuthorized ? ['audio/project-1.mp3'] : [],
        );
      },
    );

    it.each(['wrapped', 'flat'])('reads a %s job status', async (shape) => {
      const world = setup();
      const status = {
        data: { params: {} },
        result: { url: 'https://cdn.test/a.mp3' },
        state: 'completed',
      };
      world.files.audio = shape === 'flat' ? status : { data: status };

      await expect(world.prepare()).resolves.toMatchObject({
        audioUrl: 'https://cdn.test/a.mp3',
      });
    });

    it.each([
      [
        { failedReason: 'Source video is unreadable', state: 'failed' },
        'Audio extraction job video-to-audio failed: Source video is unreadable',
      ],
      [{ result: {}, state: 'completed' }, 'completed without an output URL'],
    ])('stops when extraction ends as %o', async (status, message) => {
      const world = setup();
      world.files.audio = status;

      await expect(world.prepare()).rejects.toThrow(message);
    });

    it('stops when the files service gives no job id', async () => {
      const world = setup();
      world.files.isJobIdMissing = true;

      await expect(world.prepare()).rejects.toThrow('did not return a jobId');
    });

    it('refuses to run without a files service outside development', async () => {
      const world = setup({ GENFEEDAI_MICROSERVICES_FILES_URL: undefined });

      await expect(world.prepare()).rejects.toThrow('not configured');
      expect(world.files.requests).toEqual([]);
    });

    it('still saves the highlights when the frames cannot be extracted', async () => {
      const world = setup();
      world.files.frames = { state: 'failed' };

      await world.analyze();

      expect(config(world).referenceFrames).toMatchObject({
        diagnostics: [{ code: 'clip_reference_extraction_failed' }],
      });
      expect(world.project().status).toBe('analyzed');
    });

    it('asks for no frames when no highlight is strong enough', async () => {
      const world = setup();
      world.llm.highlights = [found('Too weak', 20)];

      await world.analyze();

      expect(world.files.requests).toHaveLength(1);
      expect(config(world)).toMatchObject({
        highlights: [],
        referenceFrames: {
          diagnostics: [{ code: 'clip_reference_no_timestamps' }],
        },
      });
    });

    it('reuses the saved transcript on a retry', async () => {
      const world = setup();
      await world.analyze();
      world.files.requests.length = 0;
      world.transcribed.length = 0;

      await world.analyze({ source: source({ retryCount: 1 }) });

      expect(world.transcribed).toEqual([]);
      expect(world.files.requests.map(({ type }) => type)).toEqual([
        'extract-reference-frames',
      ]);
      expect(world.project().status).toBe('analyzed');
    });

    it.each([
      ['a different language', { language: 'fr' }],
      ['another source', { source: { fingerprint: 'sha256:other' } }],
    ])('transcribes again for %s', async (_label, change) => {
      const world = setup();
      await world.analyze();
      world.transcribed.length = 0;

      await world.analyze({
        ...change,
        source: source({ retryCount: 1, ...((change as Row).source as Row) }),
      });

      expect(world.transcribed).toHaveLength(1);
    });
  });

  describe('brand context for highlights', () => {
    const branded = (organizationId: string) => {
      const world = setup();
      world.project().brandId = 'brand-1';
      world.tables.insert('brand', {
        agentConfig: {
          voice: {
            audience: 'Indie founders',
            doNotSoundLike: ['hype'],
            messagingPillars: ['shipping'],
            tone: 'Direct',
          },
        },
        id: 'brand-1',
        label: 'Shipyard',
        organizationId,
      });
      return world;
    };
    const prompt = (world: ReturnType<typeof setup>) =>
      JSON.stringify(world.llm.requests[0]?.messages);

    it("tells the model the brand's channel", async () => {
      const world = branded(ORG);

      await world.highlight();

      for (const line of [
        'Shipyard',
        'Indie founders',
        'Direct',
        'shipping',
        'hype',
      ]) {
        expect(prompt(world)).toContain(line);
      }
    });

    it("never sends another organization's brand", async () => {
      const world = branded(OTHER_ORG);

      await world.highlight();

      expect(prompt(world)).not.toContain('Shipyard');
    });
  });

  describe('a public YouTube session', () => {
    it('writes to the session and never to a project', async () => {
      const world = setup();

      await world.analyze({ projectId: PUBLIC_PROJECT });

      expect(world.publicPatches.at(-1)).toEqual([
        PUBLIC_PROJECT,
        expect.objectContaining({ progress: 100, status: 'ready' }),
      ]);
      expect(world.project().status).toBe('pending');
    });

    it('fails a video in which nobody speaks instead of showing an empty result', async () => {
      const world = setup();
      world.speech.transcription = {
        duration: 0,
        language: 'en',
        segments: [],
        srt: '',
        text: '',
      };

      const reason = await world.analyze({ projectId: PUBLIC_PROJECT }).then(
        () => 'analyzed',
        (error: Error) => error.message,
      );
      await world.fail({ projectId: PUBLIC_PROJECT }, reason);

      const statuses = world.publicPatches.map(([, patch]) => patch.status);
      expect(statuses).not.toContain('ready');
      expect(world.publicPatches).toContainEqual([
        PUBLIC_PROJECT,
        {
          error:
            'We found no speech in this video. Use one where someone talks.',
          status: 'failed',
        },
      ]);
    });

    it('records a failure on the session', async () => {
      const world = setup();

      await world.fail({ projectId: PUBLIC_PROJECT });

      expect(world.publicPatches).toContainEqual([
        PUBLIC_PROJECT,
        { error: 'Highlights unavailable', status: 'failed' },
      ]);
    });
  });

  describe('when the run fails', () => {
    it('shows the creator the reason without the internal step name', async () => {
      const world = setup();

      await world.fail(
        {},
        'Nodes failed: prepare-source: Audio extraction job 7 failed',
      );

      expect(world.project()).toMatchObject({
        config: {
          source: {
            failure: {
              code: 'clip_source_processing_failed',
              message: 'Audio extraction job 7 failed',
              retryable: true,
            },
            status: 'failed',
          },
        },
        error: 'Audio extraction job 7 failed',
        status: 'failed',
      });
    });

    it.each([
      [
        'clip_source_youtube_refused',
        'YouTube refused to let us download this video. Upload the video file instead.',
        false,
        'YouTube refused to let us download this video. Upload the video file instead.',
      ],
      [
        'clip_source_youtube_private',
        'This YouTube video is private. Upload the video file instead.',
        false,
        'This YouTube video is private. Upload the video file instead.',
      ],
      [
        'clip_source_youtube_unavailable',
        'This YouTube video is not available. Upload the video file instead.',
        false,
        'This YouTube video is not available. Upload the video file instead.',
      ],
      [
        'clip_source_too_long',
        'Clip sources may be up to 6 hours long.',
        false,
        'Clip sources may be up to 6 hours long.',
      ],
      [
        'clip_source_no_speech',
        'We found no speech in this video. Use one where someone talks.',
        false,
        'We found no speech in this video. Use one where someone talks.',
      ],
      [
        'clip_source_youtube_download_failed',
        'We could not download this video from YouTube. Try again, or upload the video file.',
        true,
        'yt-dlp exited with code 1: ERROR: [youtube] abc: HTTP Error 503',
      ],
    ])(
      'stores %s with its plain message',
      async (code, message, retryable, thrown) => {
        const world = setup();

        await world.fail(
          {},
          `Nodes failed: prepare-source: Audio extraction job 7 failed: ${thrown}`,
        );

        expect(world.project()).toMatchObject({
          config: {
            source: { failure: { code, message, retryable }, status: 'failed' },
          },
          error: message,
          status: 'failed',
        });
      },
    );

    it('keeps the stored copy made by an earlier step', async () => {
      const world = setup();
      const artifact = { storageKey: 'videos/source.mp4' };
      world.project().config = { source: source({ artifact }) };

      await world.fail();

      expect(config(world).source).toMatchObject({
        artifact,
        status: 'failed',
      });
    });

    it.each([
      ['a newer retry', { retryCount: 1 }, source()],
      ['a different source', { fingerprint: 'sha256:other' }, source()],
      ['a retried source and a job without one', { retryCount: 1 }, undefined],
    ])('leaves %s alone', async (_label, change, attempted) => {
      const world = setup();
      world.project().config = { source: source(change) };

      await world.fail({ source: attempted });

      expect(world.project().status).toBe('pending');
    });

    it('fails a never retried source for a job without one', async () => {
      const world = setup();

      await world.fail({ source: undefined });

      expect(world.project().status).toBe('failed');
      expect(config(world).source).toMatchObject({ status: 'failed' });
    });

    it('settles a stuck run when the failure workflow fails too', async () => {
      const world = setup();

      await world.terminalFailures.get('clipper.analysis')?.({
        inputValues: { job: job() },
        organizationId: ORG,
        workflowError: 'Action contract input validation failed',
      });

      expect(world.project().status).toBe('failed');
    });

    it('refuses to settle a job of another tenant', async () => {
      const world = setup();

      await expect(
        world.terminalFailures.get('clipper.analysis')?.({
          inputValues: { job: job({ orgId: OTHER_ORG }) },
          organizationId: ORG,
          workflowError: 'failed',
        }),
      ).rejects.toThrow('no project for its tenant');

      expect(world.project().status).toBe('pending');
    });
  });

  it.each([
    ['prepare-source', 'job'],
    ['transcribe', 'prepared'],
    ['detect-highlights', 'transcribed'],
    ['extract-reference-frames', 'highlighted'],
    ['persist', 'referenced'],
    ['fail', 'job'],
  ])(
    'refuses a forged organization or member before %s does anything',
    async (name, field) => {
      const world = setup();

      for (const actor of [{ orgId: OTHER_ORG }, { userId: 'cuseranother' }]) {
        const data = job(actor);
        await expect(
          world.step(name, {
            [field]: field === 'job' ? data : { data },
          }),
        ).rejects.toThrow('does not match its execution actor');
      }

      expect(world.statements).toEqual([]);
      expect(world.files.requests).toEqual([]);
      expect(world.llm.requests).toEqual([]);
      expect(world.transcribed).toEqual([]);
    },
  );
});
