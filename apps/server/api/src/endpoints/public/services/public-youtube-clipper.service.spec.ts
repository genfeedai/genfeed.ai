import type { PublicToolUploadService } from '@api/collections/workflows/services/public-tool-upload.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { PublicYoutubeClipperService } from '@api/endpoints/public/services/public-youtube-clipper.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import type {
  PublicClipperToolStoreService,
  StoredPublicYoutubeClipperSession,
} from '@api/services/public-clipper-tool/public-clipper-tool-store.service';
import {
  isRetiredAgentChatModel,
  LLM_DEFAULTS,
} from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { BadRequestException, GoneException } from '@nestjs/common';

const token = 'a'.repeat(43);
const uploadToken = 'u'.repeat(43);
const source = {
  contentType: 'video/mp4',
  mediaUrl: 'https://cdn.example/ingredients/videos/upload-1.mp4',
  storageKey: 'ingredients/videos/upload-1.mp4',
  title: 'My talk',
  uploadArtifactId: 'artifact-1',
};
const storedSession: StoredPublicYoutubeClipperSession = {
  createdAt: '2026-08-26T10:00:00.000Z',
  expiresAt: '2026-08-26T12:00:00.000Z',
  highlights: [],
  id: 'session-1',
  language: 'en',
  preview: { status: 'available' },
  progress: 0,
  sourceFingerprint: 'fingerprint',
  sourceVideoS3Key: source.storageKey,
  sourceVideoUrl: source.mediaUrl,
  status: 'queued',
  transcriptSegments: [],
};

describe('PublicYoutubeClipperService', () => {
  const scheduledAnalysisJobs: unknown[] = [];
  const files = { getJobStatus: vi.fn(), processVideo: vi.fn() };
  const filesClient = { getPresignedDownloadUrlForObjectKey: vi.fn() };
  const config = { isAuthorizedMediaDeliveryEnabled: false };
  const logger = createMockLogger();
  const store = {
    createSession: vi.fn(),
    deleteSession: vi.fn(),
    getSession: vi.fn(),
    patchByToken: vi.fn(),
    releaseFailedSession: vi.fn(),
    reservePreview: vi.fn(),
    toWorkerProjectId: vi.fn(),
  };
  const uploads = { requireUploaded: vi.fn() };
  let actions: Map<
    string,
    (request: { input: Record<string, unknown> }) => Promise<unknown>
  >;
  let service: PublicYoutubeClipperService;
  let runner: SystemWorkflowRunnerService;

  beforeEach(() => {
    vi.clearAllMocks();
    config.isAuthorizedMediaDeliveryEnabled = false;
    scheduledAnalysisJobs.length = 0;
    store.createSession.mockResolvedValue({
      isNew: true,
      previewToken: token,
      session: storedSession,
    });
    store.toWorkerProjectId.mockReturnValue(
      `public-youtube-clipper-session-${'f'.repeat(64)}`,
    );
    store.getSession.mockResolvedValue(storedSession);
    uploads.requireUploaded.mockResolvedValue(source);
    actions = new Map();
    const actionRequest = (input: Record<string, unknown>) => ({ input });
    runner = {
      registerAction: vi.fn(
        (
          actionId: string,
          executor: (request: {
            input: Record<string, unknown>;
          }) => Promise<unknown>,
        ) => {
          actions.set(actionId, executor);
        },
      ),
      registerWorkflow: vi.fn(),
      runWorkflow: vi.fn(
        async (input: {
          canonicalId: string;
          inputValues?: Record<string, unknown>;
        }) => {
          if (input.canonicalId === 'public-youtube-clipper.create') {
            const sessionEnvelope = await actions.get(
              'youtube.clipper.create-session',
            )?.(
              actionRequest({
                idempotencyKey: input.inputValues?.idempotencyKey,
                source,
              }),
            );
            const envelope = sessionEnvelope as {
              analysisJobs?: unknown[];
              previewToken?: string;
            };
            scheduledAnalysisJobs.push(...(envelope.analysisJobs ?? []));
            return {
              provenance: {},
              result: await actions.get('youtube.clipper.read-session')?.(
                actionRequest({ previewToken: envelope.previewToken }),
              ),
            };
          }
          if (input.canonicalId === 'public-youtube-clipper.preview') {
            const previewEnvelope = await actions.get(
              'youtube.clipper.reserve-preview',
            )?.(
              actionRequest({
                previewToken: input.inputValues?.previewToken,
                recommendationId: input.inputValues?.recommendationId,
              }),
            );
            return {
              provenance: {},
              result: await actions.get('youtube.clipper.dispatch-preview')?.(
                actionRequest({ previewEnvelope }),
              ),
            };
          }
          return {
            provenance: {},
            result: await actions.get('youtube.clipper.read-session')?.(
              actionRequest({ previewToken: input.inputValues?.previewToken }),
            ),
          };
        },
      ),
    } as unknown as SystemWorkflowRunnerService;
    service = new PublicYoutubeClipperService(
      asConfigService(config),
      files as unknown as FileQueueService,
      filesClient as unknown as FilesClientService,
      logger,
      runner,
      store as unknown as PublicClipperToolStoreService,
      uploads as unknown as PublicToolUploadService,
    );
    service.onModuleInit();
  });

  it('analyzes the stored upload with the free analysis model', async () => {
    await service.create(uploadToken, 'request-key-1');

    expect(store.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'request-key-1',
        sourceArtifact: expect.objectContaining({
          storageKey: source.storageKey,
        }),
        uploadArtifactId: source.uploadArtifactId,
      }),
    );
    expect(scheduledAnalysisJobs).toContainEqual(
      expect.objectContaining({
        highlightFallback: 'deterministic',
        highlightModel: LLM_DEFAULTS.fastText,
        maxClips: 3,
        maxSourceDurationSeconds: 3600,
        projectId: `public-youtube-clipper-session-${'f'.repeat(64)}`,
        source: expect.objectContaining({
          artifact: expect.objectContaining({ storageKey: source.storageKey }),
          kind: 'upload',
        }),
      }),
    );
  });

  it('asks an active model for highlights, never a retired one', () => {
    expect(isRetiredAgentChatModel(LLM_DEFAULTS.fastText)).toBe(false);
  });

  it('refuses an expired upload before any cost-bearing work', async () => {
    uploads.requireUploaded.mockRejectedValueOnce(
      new BadRequestException('expired'),
    );

    await expect(service.create(uploadToken)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(runner.runWorkflow).not.toHaveBeenCalled();
    expect(scheduledAnalysisJobs).toHaveLength(0);
  });

  it('preserves unrelated workflow failures', async () => {
    const failure = new Error('Redis unavailable');
    vi.mocked(runner.runWorkflow).mockRejectedValueOnce(failure);

    await expect(service.create(uploadToken)).rejects.toBe(failure);
  });

  it('emits a token-free code when the read-session action is gone', async () => {
    store.getSession.mockRejectedValueOnce(
      new GoneException('Expired public clip session'),
    );
    const readSession = actions.get('youtube.clipper.read-session');

    try {
      await readSession?.({ input: { previewToken: token } });
      expect.unreachable('Expected the read-session action to reject');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        '[public_youtube_clipper_expired_or_claimed]',
      );
      expect((error as Error).message).not.toContain(token);
    }
  });

  it.each(['getSession', 'reservePreview'] as const)(
    'emits the session code when reserve-preview %s is gone',
    async (operation) => {
      const highlight = {
        clip_type: 'educational',
        end_time: 40,
        id: 'moment-1',
        start_time: 10,
        summary: 'Useful moment',
        tags: [],
        title: 'Useful moment',
        virality_score: 80,
      };
      if (operation === 'getSession') {
        store.getSession.mockRejectedValueOnce(
          new GoneException('Expired public clip session'),
        );
      } else {
        store.getSession.mockResolvedValueOnce({
          ...storedSession,
          highlights: [highlight],
          status: 'ready',
        });
        store.reservePreview.mockRejectedValueOnce(
          new GoneException('Expired public clip session'),
        );
      }
      const reservePreview = actions.get('youtube.clipper.reserve-preview');

      await expect(
        reservePreview?.({
          input: { previewToken: token, recommendationId: 'moment-1' },
        }),
      ).rejects.toThrow('[public_youtube_clipper_expired_or_claimed]');
    },
  );

  it('restores a bounded gone response from a coded read-session failure', async () => {
    vi.mocked(runner.runWorkflow).mockRejectedValueOnce(
      new Error(
        'Nodes failed: read-session: [public_youtube_clipper_expired_or_claimed]',
      ),
    );

    try {
      await service.read(token);
      expect.unreachable('Expected read to reject an expired session');
    } catch (error) {
      expect(error).toBeInstanceOf(GoneException);
      expect((error as GoneException).getResponse()).toEqual({
        code: 'public_youtube_clipper_expired_or_claimed',
        detail: 'This free-tool session has expired or was already claimed.',
        title: 'Gone',
      });
    }
  });

  it.each([
    ['create', () => service.create(uploadToken)],
    ['preview', () => service.requestPreview(token, 'moment-1')],
  ])(
    'restores a bounded gone response from coded %s failure',
    async (_label, invoke) => {
      vi.mocked(runner.runWorkflow).mockRejectedValueOnce(
        new Error(
          'Nodes failed: operation: [public_youtube_clipper_expired_or_claimed]',
        ),
      );

      try {
        await invoke();
        expect.unreachable('Expected the public operation to reject');
      } catch (error) {
        expect(error).toBeInstanceOf(GoneException);
        expect((error as GoneException).getResponse()).toEqual({
          code: 'public_youtube_clipper_expired_or_claimed',
          detail: 'This free-tool session has expired or was already claimed.',
          title: 'Gone',
        });
      }
    },
  );

  it('preserves unrelated read workflow failures', async () => {
    const failure = new Error('Redis unavailable');
    vi.mocked(runner.runWorkflow).mockRejectedValueOnce(failure);

    await expect(service.read(token)).rejects.toBe(failure);
  });

  it('does not enqueue a second analysis for an idempotent replay', async () => {
    store.createSession.mockResolvedValue({
      isNew: false,
      previewToken: token,
      session: storedSession,
    });

    await service.create(uploadToken, 'request-key-1');

    expect(scheduledAnalysisJobs).toHaveLength(0);
  });

  it('registers terminal workflow compensation for analysis scheduling failure', async () => {
    const createWorkflow = vi
      .mocked(runner.registerWorkflow)
      .mock.calls.map(([definition]) => definition)
      .find(
        (definition) =>
          definition.canonicalId === 'public-youtube-clipper.create',
      );
    expect(createWorkflow?.definition.edges).toContainEqual({
      id: 'analysis-failure-to-release',
      source: 'schedule-analysis',
      sourceHandle: 'failure',
      target: 'release-session',
      targetHandle: 'failure',
    });

    await actions.get('youtube.clipper.release-session')?.({
      input: {
        failure: {
          error: 'Redis unavailable',
          failedNodeId: 'schedule-analysis',
          nodeOutputs: {
            'create-session': {
              idempotencyKey: 'request-key-1',
              isNew: true,
              previewToken: token,
              session: storedSession,
            },
          },
        },
      },
    });

    expect(store.releaseFailedSession).toHaveBeenCalledWith(
      token,
      'fingerprint',
      'request-key-1',
    );
  });

  it.each(['generating patch', 'failure patch'] as const)(
    'emits the session code when the dispatch %s is gone',
    async (stage) => {
      const highlight = {
        clip_type: 'educational',
        end_time: 40,
        id: 'moment-1',
        start_time: 10,
        summary: 'Useful moment',
        tags: [],
        title: 'Useful moment',
        virality_score: 80,
      };
      const readySession = {
        ...storedSession,
        highlights: [highlight],
        sourceVideoS3Key: 'videos/public-source.mp4',
        status: 'ready' as const,
      };
      if (stage === 'generating patch') {
        files.processVideo.mockResolvedValueOnce({
          jobId: 'public-youtube-preview-session-1',
        });
      } else {
        files.processVideo.mockRejectedValueOnce(
          new Error('Files queue unavailable'),
        );
      }
      store.patchByToken.mockRejectedValueOnce(
        new GoneException('Expired public clip session'),
      );
      const dispatchPreview = actions.get('youtube.clipper.dispatch-preview');

      await expect(
        dispatchPreview?.({
          input: {
            previewEnvelope: {
              highlight,
              jobId: 'public-youtube-preview-session-1',
              previewToken: token,
              reserved: readySession,
            },
          },
        }),
      ).rejects.toThrow('[public_youtube_clipper_expired_or_claimed]');
    },
  );

  describe('a finished preview', () => {
    const cutJobId = 'public-youtube-preview-session-1';
    const cdnUrl = 'https://cdn.example/ingredients/videos/preview-1';
    const s3Key = 'ingredients/videos/preview-1';
    const signedUrl = `${cdnUrl}?Signature=abc`;
    let stored: StoredPublicYoutubeClipperSession;

    beforeEach(() => {
      stored = {
        ...storedSession,
        preview: {
          isVerticalJob: true,
          jobId: 'vertical-job-1',
          recommendationId: 'moment-1',
          status: 'generating',
        },
        status: 'ready',
      };
      store.getSession.mockImplementation(async () => stored);
      store.patchByToken.mockImplementation(
        async (
          _token: string,
          patch: Partial<StoredPublicYoutubeClipperSession>,
        ) => {
          stored = { ...stored, ...patch };
          return stored;
        },
      );
      files.getJobStatus.mockResolvedValue({
        result: { s3Key, url: cdnUrl },
        state: 'completed',
      });
      files.processVideo.mockResolvedValue({ status: 'queued' });
    });

    it('is made vertical before the visitor sees it', async () => {
      // The files service names each job itself and knows no other name.
      const verticalJobId = 'bac6941b-789c-4c78-ab14-8e02756f1ca1';
      stored = {
        ...stored,
        preview: {
          jobId: cutJobId,
          recommendationId: 'moment-1',
          status: 'generating',
        },
      };
      files.processVideo.mockResolvedValue({
        jobId: verticalJobId,
        status: 'queued',
      });
      files.getJobStatus.mockImplementation(async (jobId: string) => {
        if (![cutJobId, verticalJobId].includes(jobId)) {
          throw new Error('Job not found');
        }
        return { result: { s3Key, url: cdnUrl }, state: 'completed' };
      });

      files.processVideo.mockRejectedValueOnce(
        new Error('Files queue unavailable'),
      );
      const whileUnavailable = await service.read(token);
      expect(whileUnavailable.preview.status).toBe('generating');

      const afterCut = await service.read(token);

      expect(afterCut.preview).toEqual({
        recommendationId: 'moment-1',
        status: 'generating',
      });
      expect(files.processVideo).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({ height: 1920, s3Key, width: 1080 }),
          type: 'convert-to-portrait',
        }),
      );

      const afterFraming = await service.read(token);

      expect(afterFraming.preview).toMatchObject({
        status: 'ready',
        url: cdnUrl,
      });
    });

    it('gets a signed link when the CDN only serves signed ones', async () => {
      config.isAuthorizedMediaDeliveryEnabled = true;
      filesClient.getPresignedDownloadUrlForObjectKey.mockResolvedValue(
        signedUrl,
      );

      const response = await service.read(token);

      expect(response.preview).toMatchObject({
        status: 'ready',
        url: signedUrl,
      });
      expect(stored.preview.url).toBe(cdnUrl);
    });

    it('stays in progress until a link can be signed', async () => {
      config.isAuthorizedMediaDeliveryEnabled = true;
      filesClient.getPresignedDownloadUrlForObjectKey
        .mockRejectedValueOnce(new Error('Files service unavailable'))
        .mockResolvedValueOnce(signedUrl);

      const first = await service.read(token);
      expect(first.preview.status).toBe('generating');
      expect(first.preview.url).toBeUndefined();

      const second = await service.read(token);
      expect(second.preview).toMatchObject({ status: 'ready', url: signedUrl });
    });
  });

  it('renders the one preview from the durable source artifact', async () => {
    const readySession = {
      ...storedSession,
      highlights: [
        {
          clip_type: 'educational',
          end_time: 40,
          id: 'moment-1',
          start_time: 10,
          summary: 'Useful moment',
          tags: [],
          title: 'Useful moment',
          virality_score: 80,
        },
      ],
      sourceVideoS3Key: 'videos/public-source.mp4',
      status: 'ready' as const,
      transcriptSegments: [{ end: 40, start: 0, text: 'Transcript' }],
    };
    store.getSession.mockResolvedValue(readySession);
    store.reservePreview.mockResolvedValue({
      ...readySession,
      preview: {
        jobId: 'public-youtube-preview-session-1',
        recommendationId: 'moment-1',
        status: 'queued',
      },
    });
    files.processVideo.mockResolvedValue({
      ingredientId: 'public-youtube-preview-session-1',
      jobId: 'public-youtube-preview-session-1',
      status: 'queued',
      type: 'clip-trim',
    });
    store.patchByToken.mockResolvedValue({
      ...readySession,
      preview: {
        jobId: 'public-youtube-preview-session-1',
        recommendationId: 'moment-1',
        status: 'generating',
      },
    });

    await service.requestPreview(token, 'moment-1');

    expect(files.processVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          endTime: 40,
          s3Key: 'videos/public-source.mp4',
          startTime: 10,
        }),
      }),
    );
    expect(files.processVideo.mock.calls[0][0].params).not.toHaveProperty(
      'inputPath',
    );
  });
});
