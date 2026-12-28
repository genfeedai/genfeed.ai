import type { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import { ClipperAnalysisWorkflowService } from '@api/collections/clipper-projects/services/clipper-analysis-workflow.service';
import {
  CLIPPER_ANALYSIS_FAILURE_WORKFLOW_ID,
  CLIPPER_ANALYSIS_WORKFLOW_ID,
} from '@api/collections/clipper-projects/services/clipper-analysis-workflow-definition';
import type { ClipperAvatarBillingService } from '@api/collections/clipper-projects/services/clipper-avatar-billing.service';
import { ClipperFactoryWorkflowService } from '@api/collections/clipper-projects/services/clipper-factory-workflow.service';
import { CLIPPER_FACTORY_WORKFLOW_ID } from '@api/collections/clipper-projects/services/clipper-factory-workflow-definition';
import { ClipperGenerationService } from '@api/collections/clipper-projects/services/clipper-generation.service';
import {
  CLIPPER_GENERATION_CHILD_WORKFLOW_ID,
  CLIPPER_GENERATION_WORKFLOW_ID,
} from '@api/collections/clipper-projects/services/clipper-generation-workflow-definition';
import type { ClipperHighlightDetector } from '@api/collections/clipper-projects/services/clipper-highlight-detector.service';
import { RawCutClipService } from '@api/collections/clipper-projects/services/raw-cut-clip.service';
import type { ClipperResultsService } from '@api/collections/clipper-results/clipper-results.service';
import { createSystemWorkflowEngine } from '@api/collections/workflows/fixtures/system-workflow-engine.fixture';
import type { PublicToolUploadService } from '@api/collections/workflows/services/public-tool-upload.service';
import {
  PUBLIC_LONG_FORM_ORGANIZATION_ID,
  PUBLIC_LONG_FORM_USER_ID,
  YOUTUBE_LONG_FORM_ACTION_IDS,
} from '@api/collections/workflows/services/youtube-long-form-workflow.constants';
import { PublicYoutubeClipperService } from '@api/endpoints/public/services/public-youtube-clipper.service';
import type { AvatarVideoService } from '@api/services/avatar-video/avatar-video.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { PublicClipperToolStoreService } from '@api/services/public-clipper-tool/public-clipper-tool-store.service';
import { WhisperService } from '@api/services/whisper/whisper.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import { downloadBounded } from '@libs/security/bounded-download';
import type { HttpService } from '@nestjs/axios';
import type { ModuleRef } from '@nestjs/core';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@libs/security/bounded-download', () => ({
  downloadBounded: vi.fn(),
}));

/** One segment exactly as the pinned speech model returns it. */
const PROVIDER_SEGMENT = {
  avg_logprob: -0.21,
  compression_ratio: 1.4,
  end: 40,
  id: 0,
  no_speech_prob: 0.02,
  seek: 0,
  start: 0,
  temperature: 0,
  text: ' Most teams post more. The good ones post better.',
  tokens: [50364, 4534, 5491],
};
const TIMED_SEGMENT = {
  end: PROVIDER_SEGMENT.end,
  start: PROVIDER_SEGMENT.start,
  text: PROVIDER_SEGMENT.text,
};
const DETECTED = {
  clip_type: 'hook',
  end_time: 40,
  start_time: 0,
  summary: 'Quality beats volume.',
  tags: ['content'],
  title: 'Post better, not more',
  virality_score: 88,
};
const SOURCE = {
  artifact: {
    contentType: 'video/mp4',
    mediaUrl: 'https://cdn.example/ingredients/videos/upload-1.mp4',
    storageKey: 'ingredients/videos/upload-1.mp4',
  },
  contentType: 'video/mp4',
  fingerprint: 'sha256:source',
  flow: 'review',
  kind: 'upload',
  maxRetries: 3,
  retryCount: 0,
  schemaVersion: 1,
  status: 'queued',
  updatedAt: '2026-12-26T12:00:00.000Z',
};
const JOB = {
  highlightFallback: 'deterministic',
  language: 'en',
  maxClips: 3,
  minViralityScore: 0,
  orgId: 'org-1',
  projectId: 'project-1',
  source: SOURCE,
  userId: 'user-1',
  youtubeUrl: SOURCE.artifact.mediaUrl,
};
const UPLOADED_VIDEO = {
  contentType: 'video/mp4',
  mediaUrl: SOURCE.artifact.mediaUrl,
  storageKey: SOURCE.artifact.storageKey,
  title: 'A talk',
  uploadArtifactId: 'artifact-1',
};
const PUBLIC_ACTOR = {
  organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
  userId: PUBLIC_LONG_FORM_USER_ID,
};
const AVATAR_IDENTITY = {
  avatarId: 'look-1',
  avatarRef: {
    avatarType: 'photo_avatar',
    connection: {
      kind: 'platform',
      organizationId: 'org-1',
      provider: 'heygen',
    },
    groupId: null,
    label: 'Studio look',
    lookId: 'look-1',
    ownership: 'private',
    preview: null,
    provider: 'heygen',
    readiness: {
      consentStatus: null,
      groupStatus: null,
      lookStatus: 'completed',
      reason: null,
      usable: true,
    },
    source: 'heygen-look',
    supportedEngines: ['avatar_iv'],
    version: 1,
  },
  voiceId: 'voice-1',
  voiceRef: {
    externalVoiceId: 'voice-1',
    provider: 'heygen',
    source: 'catalog',
  },
};

/** The session scripts' effect on Redis, without Lua or expiry. */
function createSessionRedis(): RedisService {
  const values = new Map<string, string>();
  const merge = (key: string, patch: object) => {
    const updated = JSON.stringify({
      ...JSON.parse(values.get(key) ?? '{}'),
      ...patch,
    });
    values.set(key, updated);
    return updated;
  };
  const client = {
    eval: async (_script: string, keyCount: number, ...args: string[]) => {
      const [key, second, third] = args;
      if (keyCount === 3) {
        values.set(key, args[3]);
        return ['created', args[5]];
      }
      return args.length === 2
        ? merge(key, JSON.parse(second))
        : [
            'reserved',
            merge(key, {
              preview: {
                jobId: third,
                recommendationId: second,
                status: 'queued',
              },
            }),
          ];
    },
    get: async (key: string) => values.get(key) ?? null,
  };
  return { getPublisher: () => client } as unknown as RedisService;
}

/**
 * Runs the published Clipper graphs through the real engine. Only the files
 * service, speech model, highlight model and avatar provider are stubbed.
 */
describe('Clipper workflow engine execution', () => {
  const projects = {
    findOne: vi.fn(),
    patch: vi.fn(),
    reconcileTerminalState: vi.fn(),
  };
  const results = { create: vi.fn(), findByProject: vi.fn(), patch: vi.fn() };
  const files = { getJobStatus: vi.fn(), processVideo: vi.fn() };
  const avatarProvider = { generateVideo: vi.fn() };
  const http = { get: vi.fn(), post: vi.fn() };
  const replicate = { transcribeAudio: vi.fn() };
  let engine: ReturnType<typeof createSystemWorkflowEngine>;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(downloadBounded).mockResolvedValue({
      data: Buffer.from('audio'),
    } as Awaited<ReturnType<typeof downloadBounded>>);
    http.post.mockImplementation((_url: string, body: { type: string }) =>
      of({ data: { jobId: body.type } }),
    );
    http.get.mockImplementation((url: string) =>
      of({
        data: url.endsWith('video-to-audio')
          ? {
              result: {
                outputUrl: 'https://cdn.example/audio.mp3',
                s3Key: 'audio.mp3',
              },
              state: 'completed',
            }
          : { failedReason: 'no frames', state: 'failed' },
      }),
    );
    replicate.transcribeAudio.mockResolvedValue({
      duration: 40,
      language: 'en',
      segments: [PROVIDER_SEGMENT],
      text: PROVIDER_SEGMENT.text,
    });
    projects.findOne.mockResolvedValue({ source: SOURCE });
    results.create.mockResolvedValue({ id: 'clip-1' });
    results.findByProject.mockResolvedValue([{ id: 'clip-1' }]);
    files.processVideo.mockResolvedValue({ jobId: 'trim-1', status: 'queued' });
    avatarProvider.generateVideo.mockResolvedValue({
      jobId: 'avatar-1',
      providerName: 'heygen',
      status: 'processing',
    });

    const config = asConfigService({
      cdnUrl: 'https://cdn.example',
      get: vi.fn(),
      isAuthorizedMediaDeliveryEnabled: false,
      isDevelopment: true,
    });
    engine = createSystemWorkflowEngine();
    engine.runner.registerAction(
      YOUTUBE_LONG_FORM_ACTION_IDS.RESOLVE_SOURCE,
      async () => UPLOADED_VIDEO,
    );
    const store = new PublicClipperToolStoreService(
      createSessionRedis(),
      createMockLogger(),
    );
    new PublicYoutubeClipperService(
      config,
      files as unknown as FileQueueService,
      {} as FilesClientService,
      createMockLogger(),
      engine.runner,
      store,
      {} as PublicToolUploadService,
    ).onModuleInit();
    new ClipperFactoryWorkflowService(
      projects as unknown as ClipperProjectsService,
      results as unknown as ClipperResultsService,
      engine.runner,
    ).onModuleInit();
    new ClipperGenerationService(
      generationKindsWithOff(),
      results as unknown as ClipperResultsService,
      {
        getProvider: () => avatarProvider,
      } as unknown as AvatarVideoService,
      new RawCutClipService(
        files as unknown as FileQueueService,
        createMockLogger(),
      ),
      createMockLogger(),
      {} as ClipperAvatarBillingService,
      undefined,
      projects as unknown as ClipperProjectsService,
      { get: () => engine.runner } as unknown as ModuleRef,
    ).onModuleInit();
    new ClipperAnalysisWorkflowService(
      createMockLogger(),
      projects as unknown as ClipperProjectsService,
      new WhisperService(
        config,
        createMockLogger(),
        {} as FileQueueService,
        replicate as unknown as ReplicateService,
        {} as MediaUrlService,
        {} as AuthorizedMediaUrlService,
      ),
      http as unknown as HttpService,
      config,
      {
        detectHighlights: vi.fn().mockResolvedValue([DETECTED]),
      } as unknown as ClipperHighlightDetector,
      store,
      engine.runner,
      {} as FilesClientService,
    ).onModuleInit();
  });

  it('analyzes an uploaded project from the raw speech model response', async () => {
    const { errors } = await engine.run(CLIPPER_ANALYSIS_WORKFLOW_ID, {
      job: JOB,
    });

    expect(errors).toEqual([]);
    expect(projects.patch).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({ transcriptSegments: [TIMED_SEGMENT] }),
      [],
      'org-1',
    );
    expect(projects.patch).toHaveBeenLastCalledWith(
      'project-1',
      expect.objectContaining({
        highlights: [
          expect.objectContaining({
            ...DETECTED,
            script: expect.stringContaining('post better'),
          }),
        ],
        progress: 100,
        status: 'analyzed',
      }),
      [],
      'org-1',
    );
  });

  /** Creates a free session the way the website does and returns its job. */
  async function createFreeSession() {
    const { errors, output } = await engine.run(
      'public-youtube-clipper.create',
      { uploadToken: 'u'.repeat(43) },
      {
        ...PUBLIC_ACTOR,
        nodeIds: ['resolve-source', 'create-session'],
        resultNodeId: 'create-session',
      },
    );
    expect(errors).toEqual([]);
    const { analysisJobs, previewToken } = output as {
      analysisJobs: unknown[];
      previewToken: string;
    };
    return { job: analysisJobs[0], previewToken };
  }

  it('takes a free website video from upload to a finished clip', async () => {
    const { job, previewToken } = await createFreeSession();

    const analysis = await engine.run(
      CLIPPER_ANALYSIS_WORKFLOW_ID,
      { job },
      PUBLIC_ACTOR,
    );
    expect(analysis.errors).toEqual([]);

    const analyzed = await engine.run(
      'public-youtube-clipper.read',
      { previewToken },
      PUBLIC_ACTOR,
    );
    expect(analyzed.errors).toEqual([]);
    expect(analyzed.output).toMatchObject({
      recommendations: [{ title: DETECTED.title }],
      status: 'ready',
      transcript: [TIMED_SEGMENT],
    });

    const preview = await engine.run(
      'public-youtube-clipper.preview',
      { previewToken },
      PUBLIC_ACTOR,
    );
    expect(preview.errors).toEqual([]);
    expect(files.processVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          captionContent: expect.stringContaining('Most teams post more'),
          s3Key: UPLOADED_VIDEO.storageKey,
        }),
        type: 'clip-trim',
      }),
    );

    files.getJobStatus.mockResolvedValue({
      result: { s3Key: 'clip.mp4', url: 'https://cdn.example/clip.mp4' },
      state: 'completed',
    });
    const framing = await engine.run(
      'public-youtube-clipper.read',
      { previewToken },
      PUBLIC_ACTOR,
    );
    expect(framing.output).toMatchObject({ preview: { status: 'generating' } });
    expect(files.processVideo).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'convert-to-portrait' }),
    );
    const finished = await engine.run(
      'public-youtube-clipper.read',
      { previewToken },
      PUBLIC_ACTOR,
    );
    expect(finished.errors).toEqual([]);
    expect(finished.output).toMatchObject({
      preview: { status: 'ready', url: 'https://cdn.example/clip.mp4' },
    });
  });

  it('dispatches a reviewed clip from an analyzed project', async () => {
    const plan = await engine.run(
      CLIPPER_GENERATION_WORKFLOW_ID,
      {
        request: {
          highlights: [{ ...DETECTED, id: 'moment-1', script: 'Post better.' }],
          hookApprovalRequired: false,
          mode: 'raw-cut',
          orgId: 'org-1',
          projectId: 'project-1',
          provider: 'heygen',
          runReferences: [],
          sourceVideoS3Key: SOURCE.artifact.storageKey,
          sourceVideoUrl: SOURCE.artifact.mediaUrl,
          transcriptSegments: [TIMED_SEGMENT],
          transcriptText: TIMED_SEGMENT.text,
          userId: 'user-1',
        },
        reviewContext: { attempt: 1 },
      },
      { nodeIds: ['plan-generation'], resultNodeId: 'plan-generation' },
    );
    expect(plan.errors).toEqual([]);

    const clip = await generatePlannedClip(plan.output);

    expect(clip.errors).toEqual([]);
    expect(clip.output).toMatchObject({
      clipperResultIds: ['clip-1'],
      queuedClipCount: 1,
      reconciled: true,
    });
    expect(files.processVideo).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'clip-trim' }),
    );
  });

  function generatePlannedClip(plan: unknown) {
    const { baseInput, remainingItems } = plan as {
      baseInput: { request: unknown };
      remainingItems: number[];
    };
    return engine.run(CLIPPER_GENERATION_CHILD_WORKFLOW_ID, {
      ...baseInput,
      originalIndex: remainingItems[0],
    });
  }

  it('renders an avatar clip with the saved look, voice and chosen quality', async () => {
    const plan = await engine.run(
      CLIPPER_GENERATION_WORKFLOW_ID,
      {
        request: {
          ...AVATAR_IDENTITY,
          avatarQuality: 'high',
          highlights: [{ ...DETECTED, id: 'moment-1', script: 'Post better.' }],
          mode: 'avatar',
          orgId: 'org-1',
          projectId: 'project-1',
          provider: 'heygen',
          userId: 'user-1',
        },
      },
      { nodeIds: ['plan-generation'], resultNodeId: 'plan-generation' },
    );
    expect(plan.errors).toEqual([]);

    const clip = await generatePlannedClip(plan.output);

    expect(clip.errors).toEqual([]);
    expect(avatarProvider.generateVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        avatarRef: AVATAR_IDENTITY.avatarRef,
        quality: 'high',
        script: 'Post better.',
        voiceRef: AVATAR_IDENTITY.voiceRef,
      }),
    );
  });

  it('takes a quick run with saved avatar defaults from upload to its clip', async () => {
    const { highlightFallback: _fallback, ...quickJob } = JOB;
    const plan = await engine.run(
      CLIPPER_FACTORY_WORKFLOW_ID,
      {
        job: {
          ...quickJob,
          ...AVATAR_IDENTITY,
          avatarProvider: 'heygen',
          mode: 'avatar',
          source: { ...SOURCE, flow: 'quick' },
        },
      },
      {
        nodeIds: [
          'prepare-source',
          'transcribe',
          'detect-highlights',
          'plan-generation',
        ],
        resultNodeId: 'plan-generation',
      },
    );
    expect(plan.errors).toEqual([]);

    const clip = await generatePlannedClip(plan.output);

    expect(clip.errors).toEqual([]);
    expect(avatarProvider.generateVideo).toHaveBeenCalledWith(
      expect.objectContaining({ avatarRef: AVATAR_IDENTITY.avatarRef }),
    );
  });

  it('retries from a transcript saved with the raw speech model fields', async () => {
    const source = { ...SOURCE, retryCount: 1 };
    projects.findOne.mockResolvedValue({
      analysisTranscription: {
        requestedLanguage: 'en',
        sourceFingerprint: SOURCE.fingerprint,
        transcription: {
          duration: 40,
          language: 'en',
          segments: [PROVIDER_SEGMENT],
          srt: '1\n00:00:00,000 --> 00:00:40,000\nMost teams post more.',
          text: PROVIDER_SEGMENT.text,
        },
      },
      source,
    });

    const { errors } = await engine.run(CLIPPER_ANALYSIS_WORKFLOW_ID, {
      job: { ...JOB, source },
    });

    expect(errors).toEqual([]);
    expect(replicate.transcribeAudio).not.toHaveBeenCalled();
    expect(projects.patch).toHaveBeenLastCalledWith(
      'project-1',
      expect.objectContaining({ status: 'analyzed' }),
      [],
      'org-1',
    );
  });

  it('tells a free website visitor when the analysis failed', async () => {
    const { job, previewToken } = await createFreeSession();
    const failureWorkflowId = engine.definitions.get(
      CLIPPER_ANALYSIS_WORKFLOW_ID,
    )?.failureWorkflowCanonicalId;
    expect(failureWorkflowId).toBe(CLIPPER_ANALYSIS_FAILURE_WORKFLOW_ID);

    const failure = await engine.run(
      String(failureWorkflowId),
      { job, workflowError: 'Speech model unavailable' },
      PUBLIC_ACTOR,
    );
    expect(failure.errors).toEqual([]);

    const { output } = await engine.run(
      'public-youtube-clipper.read',
      { previewToken },
      PUBLIC_ACTOR,
    );
    expect(output).toMatchObject({
      errorCode: 'public_youtube_clipper_processing_failed',
      status: 'failed',
    });
  });
});
