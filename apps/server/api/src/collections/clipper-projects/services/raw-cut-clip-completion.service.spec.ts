import type { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import type { ClipperLibraryLinkService } from '@api/collections/clipper-projects/services/clipper-library-link.service';
import type { RawCutClipService } from '@api/collections/clipper-projects/services/raw-cut-clip.service';
import { RawCutClipCompletionService } from '@api/collections/clipper-projects/services/raw-cut-clip-completion.service';
import type { ClipperResultsService } from '@api/collections/clipper-results/clipper-results.service';
import type { ClipperResultDocument } from '@api/collections/clipper-results/schemas/clipper-result.schema';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { JobState, Status } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';

function makeClip(
  overrides: Partial<ClipperResultDocument> = {},
): ClipperResultDocument {
  return {
    captionSrt: '1\n00:00:00,000 --> 00:00:03,000\nLaunch',
    createdAt: new Date(),
    data: {},
    id: 'clip-1',
    isDeleted: false,
    isSelected: false,
    mode: 'raw-cut',
    organizationId: 'org-1',
    projectId: 'project-1',
    providerJobId: 'raw-cut-trim-clip-1',
    readiness: {},
    room: 'room-1',
    sourceVideoS3Key: 'videos/source.mp4',
    startTime: 10,
    endTime: 20,
    status: 'extracting',
    terminalAt: null,
    updatedAt: new Date(),
    userId: 'user-1',
    viralityScore: null,
    ...overrides,
  } as ClipperResultDocument;
}

describe('RawCutClipCompletionService', () => {
  let service: RawCutClipCompletionService;
  let clipperLibraryLinkService: {
    linkReadyClip: ReturnType<typeof vi.fn>;
  };
  let clipperProjectsService: {
    findOne: ReturnType<typeof vi.fn>;
    reconcileTerminalState: ReturnType<typeof vi.fn>;
  };
  let clipperResultsService: {
    countActiveRawCuts: ReturnType<typeof vi.fn>;
    countRawCutsPendingProjectReconciliation: ReturnType<typeof vi.fn>;
    findActiveRawCuts: ReturnType<typeof vi.fn>;
    findRawCutsPendingProjectReconciliation: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
  };
  let fileQueueService: {
    getJobStatus: ReturnType<typeof vi.fn>;
    processVideo: ReturnType<typeof vi.fn>;
  };
  let rawCutClipService: {
    dispatchClip: ReturnType<typeof vi.fn>;
  };
  const covers = { resolveCoverStyle: vi.fn() };
  const recap = { queueIfReady: vi.fn() };
  const config = { isAuthorizedMediaDeliveryEnabled: true };
  let filesClientService: {
    getPresignedDownloadUrlForObjectKey: ReturnType<typeof vi.fn>;
    watermarkExport: ReturnType<typeof vi.fn>;
    inspectVideoQa: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    clipperLibraryLinkService = {
      linkReadyClip: vi.fn().mockResolvedValue({
        clipperResultId: 'clip-1',
        ingredientId: 'ingredient-1',
        status: 'linked',
      }),
    };
    clipperProjectsService = {
      findOne: vi
        .fn()
        .mockResolvedValue({ settings: { captionStyle: 'tiktok' } }),
      reconcileTerminalState: vi.fn().mockResolvedValue(undefined),
    };
    clipperResultsService = {
      countActiveRawCuts: vi.fn().mockResolvedValue(0),
      countRawCutsPendingProjectReconciliation: vi.fn().mockResolvedValue(0),
      findActiveRawCuts: vi.fn().mockResolvedValue([]),
      findRawCutsPendingProjectReconciliation: vi.fn().mockResolvedValue([]),
      findOne: vi.fn(),
      patch: vi.fn().mockResolvedValue(undefined),
    };
    fileQueueService = {
      getJobStatus: vi.fn(),
      processVideo: vi.fn().mockResolvedValue({
        jobId: 'raw-cut-frame-clip-1',
        status: 'waiting',
      }),
    };
    rawCutClipService = {
      dispatchClip: vi.fn().mockResolvedValue({
        jobId: 'raw-cut-trim-clip-1',
        providerName: 'raw-cut',
        status: 'waiting',
      }),
    };
    filesClientService = {
      getPresignedDownloadUrlForObjectKey: vi.fn(
        async (key: string) => `https://storage.test/${key}?signature=1`,
      ),
      watermarkExport: vi.fn(),
      inspectVideoQa: vi.fn().mockResolvedValue({
        decodeOk: true,
        detectLog: '',
        loudnessLog: '-16 LUFS',
        probeJson: JSON.stringify({
          format: { duration: '10' },
          streams: [
            {
              codec_name: 'h264',
              codec_type: 'video',
              height: 1920,
              width: 1080,
            },
            { codec_name: 'aac', codec_type: 'audio' },
          ],
        }),
      }),
    };

    service = new RawCutClipCompletionService(
      clipperLibraryLinkService as unknown as ClipperLibraryLinkService,
      clipperProjectsService as unknown as ClipperProjectsService,
      clipperResultsService as unknown as ClipperResultsService,
      fileQueueService as unknown as FileQueueService,
      filesClientService as unknown as FilesClientService,
      rawCutClipService as unknown as RawCutClipService,
      createMockLogger(),
      covers as never,
      recap as never,
      config as never,
    );
  });

  it('persists the trim output and queues subject-safe portrait framing', async () => {
    clipperResultsService.findOne.mockResolvedValue(makeClip());

    const handled = await service.handleCompletion({
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      result: {
        jobId: 'raw-cut-trim-clip-1',
        jobType: 'clip-trim',
        s3Key: 'videos/clip-1.mp4',
        url: 'https://cdn.genfeed.ai/videos/clip-1.mp4',
      },
      status: Status.COMPLETED,
      userId: 'user-1',
    });

    expect(handled).toBe(true);
    expect(fileQueueService.processVideo).toHaveBeenCalledWith({
      id: 'raw-cut-frame-clip-1',
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      params: {
        framingMode: 'contain-blur',
        height: 1920,
        isPersistedOutputOnly: true,
        s3Key: 'videos/clip-1.mp4',
        width: 1080,
      },
      room: 'room-1',
      type: 'convert-to-portrait',
      userId: 'user-1',
      websocketUrl: '/clips/clip-1',
    });
    expect(clipperResultsService.patch).toHaveBeenCalledWith(
      'clip-1',
      {
        providerJobId: 'raw-cut-frame-clip-1',
        status: 'reframing',
        videoS3Key: 'videos/clip-1.mp4',
        videoUrl: 'https://cdn.genfeed.ai/videos/clip-1.mp4',
      },
      [],
      'org-1',
    );
  });

  it('crops centered speakers, stamps the scoped mark and masters the marked video with highlighted captions', async () => {
    clipperProjectsService.findOne.mockResolvedValue({
      brandId: 'brand',
      settings: { preset: 'podcast' },
    });
    clipperResultsService.findOne
      .mockResolvedValueOnce(makeClip())
      .mockResolvedValueOnce(
        makeClip({ status: 'reframing', providerJobId: 'frame' }),
      );
    covers.resolveCoverStyle.mockResolvedValue({
      signature: { logoStorageKey: 'logos/mark', opacity: 1 },
    });
    filesClientService.watermarkExport.mockResolvedValue({
      storageKey: 'videos/marked',
      url: 'https://cdn.test/marked',
    });
    const event = {
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      status: Status.COMPLETED as const,
    };
    await service.handleCompletion({
      ...event,
      result: {
        jobType: 'clip-trim',
        s3Key: 'videos/trim',
        url: 'https://cdn.test/trim',
      },
    });
    expect(fileQueueService.processVideo.mock.calls[0][0].params).toEqual({
      framingMode: 'center-crop',
      height: 1920,
      isPersistedOutputOnly: true,
      width: 1080,
      s3Key: 'videos/trim',
    });
    await service.handleCompletion({
      ...event,
      result: {
        jobType: 'convert-to-portrait',
        jobId: 'frame',
        s3Key: 'videos/portrait',
        url: 'https://cdn.test/portrait',
      },
    });
    expect(covers.resolveCoverStyle).toHaveBeenCalledWith('brand', 'org-1');
    expect(filesClientService.watermarkExport).toHaveBeenCalledWith({
      category: 'videos',
      storageKey: 'videos/portrait',
      layers: [
        {
          position: 'top-right',
          logoStorageKey: 'logos/mark',
          opacity: 1,
          sizeRatio: 120 / 1080,
          insetXRatio: 80 / 1080,
          insetYRatio: 230 / 1080,
        },
      ],
    });
    const params = fileQueueService.processVideo.mock.calls[1][0].params;
    expect(params).toMatchObject({
      isPersistedOutputOnly: true,
      s3Key: 'videos/marked',
      isLoudnormEnabled: true,
      loudnessTargetLufs: -14,
      loudnessTruePeakDbtp: -1.5,
      loudnessLra: 11,
      captionStyle: {
        textCase: 'upper',
        activeWordColor: '#E83B3B',
        maxWordsPerGroup: 4,
        bottomAnchorRatio: 0.78,
      },
    });
    const lost = makeClip({
      videoS3Key: 'videos/marked',
      status: 'captioning',
      providerJobId: 'lost',
    });
    clipperResultsService.countActiveRawCuts.mockResolvedValue(1);
    clipperResultsService.findActiveRawCuts.mockResolvedValue([lost]);
    fileQueueService.getJobStatus.mockRejectedValue(new Error('job expired'));
    await service.reconcileActiveClips();
    expect(fileQueueService.processVideo.mock.calls[2][0].params).toEqual(
      params,
    );
  });

  it('queues caption burning after deterministic portrait framing', async () => {
    fileQueueService.processVideo.mockResolvedValueOnce({
      jobId: 'raw-cut-caption-clip-1',
      status: 'waiting',
    });
    clipperResultsService.findOne.mockResolvedValue(
      makeClip({
        providerJobId: 'raw-cut-frame-clip-1',
        status: 'reframing',
      }),
    );

    await service.handleCompletion({
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      result: {
        jobId: 'raw-cut-frame-clip-1',
        jobType: 'convert-to-portrait',
        s3Key: 'videos/clip-1-portrait.mp4',
        url: 'https://cdn.genfeed.ai/videos/clip-1-portrait.mp4',
      },
      status: Status.COMPLETED,
      userId: 'user-1',
    });

    expect(fileQueueService.processVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'raw-cut-caption-clip-1',
        params: expect.objectContaining({
          captionContent: expect.stringContaining('Launch'),
          // The project's caption preset reaches the burn-in, so the clip gets
          // visible captions in that look.
          captionStyle: expect.objectContaining({
            fontSizeRatio: 0.07,
            textCase: 'upper',
          }),
          s3Key: 'videos/clip-1-portrait.mp4',
        }),
        type: 'add-captions',
      }),
    );
    expect(clipperResultsService.patch).toHaveBeenCalledWith(
      'clip-1',
      expect.objectContaining({
        framing: expect.objectContaining({
          strategy: 'contain-blur',
          subjectSafety: 'full-source-visible',
        }),
        status: 'captioning',
      }),
      [],
      'org-1',
    );
  });

  it.each([
    ['an unsupported style', { captionStyle: 'neon-glitch' }],
    ['no chosen style', {}],
    ['the default style', { captionStyle: 'default' }],
  ])('captions in the default look for %s', async (_label, settings) => {
    clipperProjectsService.findOne.mockResolvedValue({ settings });
    clipperResultsService.findOne.mockResolvedValue(
      makeClip({ providerJobId: 'raw-cut-frame-clip-1', status: 'reframing' }),
    );

    await service.handleCompletion({
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      result: {
        jobId: 'raw-cut-frame-clip-1',
        jobType: 'convert-to-portrait',
        s3Key: 'videos/clip-1-portrait.mp4',
        url: 'https://cdn.genfeed.ai/videos/clip-1-portrait.mp4',
      },
      status: Status.COMPLETED,
      userId: 'user-1',
    });

    expect(fileQueueService.processVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          captionStyle: { fontSizeRatio: 0.058, textCase: 'as-is' },
        }),
        type: 'add-captions',
      }),
    );
  });

  it('skips caption burning and finishes the clip when the project turned captions off', async () => {
    clipperProjectsService.findOne.mockResolvedValue({
      settings: { addCaptions: false, captionStyle: 'tiktok' },
    });
    clipperResultsService.findOne.mockResolvedValue(
      makeClip({ providerJobId: 'raw-cut-frame-clip-1', status: 'reframing' }),
    );

    await service.handleCompletion({
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      result: {
        jobId: 'raw-cut-frame-clip-1',
        jobType: 'convert-to-portrait',
        s3Key: 'videos/clip-1-portrait.mp4',
        url: 'https://cdn.genfeed.ai/videos/clip-1-portrait.mp4',
      },
      status: Status.COMPLETED,
      userId: 'user-1',
    });

    expect(fileQueueService.processVideo).not.toHaveBeenCalled();
    expect(clipperResultsService.patch).toHaveBeenCalledWith(
      'clip-1',
      expect.objectContaining({
        captionedVideoS3Key: 'videos/clip-1-portrait.mp4',
        captionedVideoUrl: 'https://cdn.genfeed.ai/videos/clip-1-portrait.mp4',
        status: 'completed',
      }),
      [],
      'org-1',
    );
  });

  it('persists the captioned output and reconciles the parent project', async () => {
    clipperResultsService.findOne.mockResolvedValue(
      makeClip({
        providerJobId: 'raw-cut-caption-clip-1',
        status: 'captioning',
      }),
    );

    await service.handleCompletion({
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      result: {
        jobId: 'raw-cut-caption-clip-1',
        jobType: 'add-captions',
        s3Key: 'videos/clip-1.mp4',
        url: 'https://cdn.genfeed.ai/videos/clip-1.mp4',
      },
      status: Status.COMPLETED,
    });

    expect(clipperResultsService.patch).toHaveBeenNthCalledWith(
      1,
      'clip-1',
      {
        captionedVideoS3Key: 'videos/clip-1.mp4',
        captionedVideoUrl: 'https://cdn.genfeed.ai/videos/clip-1.mp4',
        status: 'validating',
      },
      [],
      'org-1',
    );
    expect(clipperResultsService.patch).toHaveBeenNthCalledWith(
      2,
      'clip-1',
      expect.objectContaining({
        isProjectReconciliationPending: true,
        mediaValidation: expect.objectContaining({ status: 'passed' }),
        status: 'completed',
      }),
      [],
      'org-1',
    );
    expect(clipperResultsService.patch).toHaveBeenNthCalledWith(
      3,
      'clip-1',
      { isProjectReconciliationPending: false },
      [],
      'org-1',
    );
    expect(clipperLibraryLinkService.linkReadyClip).toHaveBeenCalledWith({
      clipperResultId: 'clip-1',
      organizationId: 'org-1',
    });
    expect(clipperProjectsService.reconcileTerminalState).toHaveBeenCalledWith(
      'project-1',
      'org-1',
    );
  });

  it('keeps a ready clip when Library linking fails', async () => {
    clipperResultsService.findOne.mockResolvedValue(
      makeClip({
        providerJobId: 'raw-cut-caption-clip-1',
        status: 'captioning',
      }),
    );
    clipperLibraryLinkService.linkReadyClip.mockResolvedValue({
      clipperResultId: 'clip-1',
      error: 'Library write failed',
      status: 'failed',
    });

    await service.handleCompletion({
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      result: {
        jobId: 'raw-cut-caption-clip-1',
        jobType: 'add-captions',
        s3Key: 'videos/clip-1.mp4',
        url: 'https://cdn.genfeed.ai/videos/clip-1.mp4',
      },
      status: Status.COMPLETED,
    });

    expect(clipperResultsService.patch).toHaveBeenCalledWith(
      'clip-1',
      expect.objectContaining({ status: 'completed' }),
      [],
      'org-1',
    );
    expect(clipperProjectsService.reconcileTerminalState).toHaveBeenCalledWith(
      'project-1',
      'org-1',
    );
  });

  it('marks media that fails preflight as degraded and does not link it', async () => {
    clipperResultsService.findOne.mockResolvedValue(
      makeClip({
        providerJobId: 'raw-cut-caption-clip-1',
        status: 'captioning',
      }),
    );
    filesClientService.inspectVideoQa.mockResolvedValue({
      decodeOk: true,
      detectLog: '',
      loudnessLog: null,
      probeJson: JSON.stringify({
        format: { duration: '10' },
        streams: [
          {
            codec_name: 'h264',
            codec_type: 'video',
            height: 1080,
            width: 1920,
          },
        ],
      }),
    });

    await service.handleCompletion({
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      result: {
        jobId: 'raw-cut-caption-clip-1',
        jobType: 'add-captions',
        s3Key: 'videos/clip-1.mp4',
        url: 'https://cdn.genfeed.ai/videos/clip-1.mp4',
      },
      status: Status.COMPLETED,
    });

    expect(clipperResultsService.patch).toHaveBeenCalledWith(
      'clip-1',
      expect.objectContaining({
        mediaValidation: expect.objectContaining({
          issues: expect.arrayContaining([
            'Rendered video is not 1080x1920 portrait media.',
            'Rendered video is missing its source audio.',
          ]),
          status: 'failed',
        }),
        status: 'degraded',
      }),
      [],
      'org-1',
    );
    expect(clipperLibraryLinkService.linkReadyClip).not.toHaveBeenCalled();
  });

  it('keeps media validation retryable when inspection is unavailable', async () => {
    clipperResultsService.findOne.mockResolvedValue(
      makeClip({
        providerJobId: 'raw-cut-caption-clip-1',
        status: 'captioning',
      }),
    );
    filesClientService.inspectVideoQa.mockRejectedValue(
      new Error('Files service unavailable'),
    );

    await expect(
      service.handleCompletion({
        ingredientId: 'clip-1',
        organizationId: 'org-1',
        result: {
          jobId: 'raw-cut-caption-clip-1',
          jobType: 'add-captions',
          s3Key: 'videos/clip-1.mp4',
          url: 'https://cdn.genfeed.ai/videos/clip-1.mp4',
        },
        status: Status.COMPLETED,
      }),
    ).rejects.toThrow('Files service unavailable');

    expect(clipperResultsService.patch).toHaveBeenCalledTimes(1);
    expect(clipperResultsService.patch).toHaveBeenCalledWith(
      'clip-1',
      {
        captionedVideoS3Key: 'videos/clip-1.mp4',
        captionedVideoUrl: 'https://cdn.genfeed.ai/videos/clip-1.mp4',
        status: 'validating',
      },
      [],
      'org-1',
    );
    expect(clipperLibraryLinkService.linkReadyClip).not.toHaveBeenCalled();
    expect(
      clipperProjectsService.reconcileTerminalState,
    ).not.toHaveBeenCalled();
  });

  describe('a clip waiting for its last check', () => {
    const PLAIN_URL = 'https://cdn.genfeed.ai/videos/clip-1.mp4';
    const waiting = (minutes: number) => {
      clipperResultsService.countActiveRawCuts.mockResolvedValue(1);
      clipperResultsService.findActiveRawCuts.mockResolvedValue([
        makeClip({
          captionedVideoS3Key: 'videos/clip-1.mp4',
          captionedVideoUrl: PLAIN_URL,
          status: 'validating',
          updatedAt: new Date(Date.now() - minutes * 60_000),
        }),
      ]);
    };
    const savedStatuses = () =>
      clipperResultsService.patch.mock.calls.flatMap(
        ([, changes]) => (changes as { status?: string }).status ?? [],
      );
    const refuse = () =>
      filesClientService.inspectVideoQa.mockRejectedValue(
        new Error('Media download failed'),
      );

    it('finishes however long it waited, once the stored file can be read', async () => {
      waiting(180);
      const inspect = filesClientService.inspectVideoQa.getMockImplementation();
      // Private delivery: only a signed address can be downloaded.
      filesClientService.inspectVideoQa.mockImplementation(
        async (input: { videoUrl: string }) => {
          if (!input.videoUrl.includes('signature='))
            throw new Error('Media download failed');
          return inspect?.(input);
        },
      );

      await service.reconcileActiveClips();

      expect(savedStatuses()).toEqual(['completed']);
      expect(clipperResultsService.patch).toHaveBeenCalledWith(
        'clip-1',
        expect.objectContaining({ captionedVideoUrl: PLAIN_URL }),
        [],
        'org-1',
      );
    });

    it('reads the public address when media is not private', async () => {
      waiting(5);
      config.isAuthorizedMediaDeliveryEnabled = false;

      await service.reconcileActiveClips();
      config.isAuthorizedMediaDeliveryEnabled = true;

      expect(filesClientService.inspectVideoQa).toHaveBeenCalledWith(
        expect.objectContaining({ videoUrl: PLAIN_URL }),
      );
      expect(savedStatuses()).toEqual(['completed']);
    });

    it('stays waiting while the check is briefly unavailable', async () => {
      waiting(5);
      refuse();

      await service.reconcileActiveClips();

      expect(savedStatuses()).toEqual([]);
    });

    it('fails with its project after two hours of refused checks', async () => {
      waiting(121);
      refuse();

      await service.reconcileActiveClips();

      expect(savedStatuses()).toEqual(['failed']);
      expect(
        clipperProjectsService.reconcileTerminalState,
      ).toHaveBeenCalledWith('project-1', 'org-1');
    });
  });

  it('isolates a failed media job to its clip result', async () => {
    clipperResultsService.findOne.mockResolvedValue(makeClip());

    await service.handleCompletion({
      error: 'ffmpeg failed',
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      result: {
        jobId: 'raw-cut-trim-clip-1',
        jobType: 'clip-trim',
      },
      status: Status.FAILED,
    });

    expect(clipperResultsService.patch).toHaveBeenNthCalledWith(
      1,
      'clip-1',
      {
        error: 'ffmpeg failed',
        isProjectReconciliationPending: true,
        status: 'failed',
      },
      [],
      'org-1',
    );
    expect(clipperResultsService.patch).toHaveBeenNthCalledWith(
      2,
      'clip-1',
      { isProjectReconciliationPending: false },
      [],
      'org-1',
    );
    expect(clipperProjectsService.reconcileTerminalState).toHaveBeenCalledWith(
      'project-1',
      'org-1',
    );
    expect(fileQueueService.processVideo).not.toHaveBeenCalled();
  });

  it('polls active raw-cut jobs to recover a missed completion event', async () => {
    const clip = makeClip();
    clipperResultsService.countActiveRawCuts.mockResolvedValue(1);
    clipperResultsService.findActiveRawCuts.mockResolvedValue([clip]);
    clipperResultsService.findOne.mockResolvedValue(clip);
    fileQueueService.getJobStatus.mockResolvedValue({
      jobId: 'raw-cut-trim-clip-1',
      result: {
        jobId: 'raw-cut-trim-clip-1',
        jobType: 'clip-trim',
        s3Key: 'videos/clip-1.mp4',
        url: 'https://cdn.genfeed.ai/videos/clip-1.mp4',
      },
      state: JobState.COMPLETED,
    });

    await service.reconcileActiveClips();

    expect(fileQueueService.getJobStatus).toHaveBeenCalledWith(
      'raw-cut-trim-clip-1',
    );
    expect(fileQueueService.processVideo).toHaveBeenCalled();
  });

  it('redispatches a durably described trim when the queue job is missing', async () => {
    const clip = makeClip();
    clipperResultsService.countActiveRawCuts.mockResolvedValue(1);
    clipperResultsService.findActiveRawCuts.mockResolvedValue([clip]);
    fileQueueService.getJobStatus.mockRejectedValue(new Error('not found'));

    await service.reconcileActiveClips();

    expect(rawCutClipService.dispatchClip).toHaveBeenCalledWith({
      captionSrt: '1\n00:00:00,000 --> 00:00:03,000\nLaunch',
      clipperResultId: 'clip-1',
      endTime: 20,
      organizationId: 'org-1',
      room: 'room-1',
      sourceVideoS3Key: 'videos/source.mp4',
      sourceVideoUrl: undefined,
      startTime: 10,
      userId: 'user-1',
    });
    expect(clipperResultsService.patch).toHaveBeenCalledWith(
      'clip-1',
      { providerJobId: 'raw-cut-trim-clip-1' },
      [],
      'org-1',
    );
  });

  it('keeps a stale but active queue job alive', async () => {
    const clip = makeClip({
      updatedAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
    });
    clipperResultsService.countActiveRawCuts.mockResolvedValue(1);
    clipperResultsService.findActiveRawCuts.mockResolvedValue([clip]);
    fileQueueService.getJobStatus.mockResolvedValue({
      jobId: 'raw-cut-trim-clip-1',
      state: JobState.ACTIVE,
    });

    await service.reconcileActiveClips();

    expect(clipperResultsService.patch).not.toHaveBeenCalled();
    expect(rawCutClipService.dispatchClip).not.toHaveBeenCalled();
  });

  it('does not downgrade a completed clip when a failure event is replayed', async () => {
    clipperResultsService.findOne.mockResolvedValue(
      makeClip({
        isProjectReconciliationPending: false,
        status: 'completed',
      }),
    );

    await service.handleCompletion({
      error: 'late failure',
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      result: {
        jobId: 'raw-cut-trim-clip-1',
        jobType: 'clip-trim',
      },
      status: Status.FAILED,
    });

    expect(clipperResultsService.patch).not.toHaveBeenCalled();
    expect(
      clipperProjectsService.reconcileTerminalState,
    ).not.toHaveBeenCalled();
  });

  it('leaves the trim stage retryable when framing queueing fails', async () => {
    clipperResultsService.findOne.mockResolvedValue(makeClip());
    fileQueueService.processVideo.mockRejectedValueOnce(
      new Error('queue unavailable'),
    );

    await expect(
      service.handleCompletion({
        ingredientId: 'clip-1',
        organizationId: 'org-1',
        result: {
          jobId: 'raw-cut-trim-clip-1',
          jobType: 'clip-trim',
          s3Key: 'videos/clip-1.mp4',
          url: 'https://cdn.genfeed.ai/videos/clip-1.mp4',
        },
        status: Status.COMPLETED,
        userId: 'user-1',
      }),
    ).rejects.toThrow('queue unavailable');

    expect(clipperResultsService.patch).not.toHaveBeenCalled();
  });

  it('rejects an unscoped completion before querying clip data', async () => {
    await expect(
      service.handleCompletion({
        ingredientId: 'clip-1',
        organizationId: '',
        status: Status.COMPLETED,
      }),
    ).resolves.toBe(true);

    expect(clipperResultsService.findOne).not.toHaveBeenCalled();
  });

  it('retries parent reconciliation from a durable terminal marker', async () => {
    const clip = makeClip({
      isProjectReconciliationPending: true,
      status: 'completed',
    });
    clipperResultsService.countRawCutsPendingProjectReconciliation.mockResolvedValue(
      1,
    );
    clipperResultsService.findRawCutsPendingProjectReconciliation.mockResolvedValue(
      [clip],
    );

    await service.reconcileActiveClips();

    expect(clipperProjectsService.reconcileTerminalState).toHaveBeenCalledWith(
      'project-1',
      'org-1',
    );
    expect(clipperResultsService.patch).toHaveBeenCalledWith(
      'clip-1',
      { isProjectReconciliationPending: false },
      [],
      'org-1',
    );
  });

  it('ignores a duplicated trim event after the caption stage starts', async () => {
    clipperResultsService.findOne.mockResolvedValue(
      makeClip({
        providerJobId: 'raw-cut-trim-clip-1',
        status: 'captioning',
      }),
    );

    await service.handleCompletion({
      ingredientId: 'clip-1',
      organizationId: 'org-1',
      result: {
        jobId: 'raw-cut-trim-clip-1',
        jobType: 'clip-trim',
        s3Key: 'videos/clip-1.mp4',
        url: 'https://cdn.genfeed.ai/videos/clip-1.mp4',
      },
      status: Status.COMPLETED,
    });

    expect(clipperResultsService.patch).not.toHaveBeenCalled();
    expect(fileQueueService.processVideo).not.toHaveBeenCalled();
  });
});
