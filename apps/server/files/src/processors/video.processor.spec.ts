import os from 'node:os';
import path from 'node:path';
import { VideoProcessor } from '@files/processors/video.processor';
import { ChannelVideoJobService } from '@files/services/channel-video/channel-video-job.service';
import { VideoCompletionPublisherService } from '@files/services/video-completion/video-completion-publisher.service';
import { VideoMergeJobService } from '@files/services/video-merge/video-merge-job.service';
import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import { VideoTransition } from '@genfeedai/contracts';
import {
  FILE_JOB_TYPES as JOB_TYPES,
  type FileJobType as JobType,
} from '@genfeedai/contracts/queue';
import { RedisService } from '@libs/redis/redis.service';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Job } from 'bullmq';
import type { Mock } from 'vitest';

// Mock fs module
vi.mock('fs', () => {
  const fsMock = {
    existsSync: vi.fn().mockReturnValue(true),
    mkdirSync: vi.fn(),
    statSync: vi.fn().mockReturnValue({ size: 4096 }),
    writeFileSync: vi.fn(),
  };
  // `font-file.util` reads the default export (`import fs from 'node:fs'`).
  return { ...fsMock, default: fsMock };
});

// Mock services
class MockFFmpegService {
  constructorName = 'MockFFmpegService';
  loggerService = {} as unknown;
  binaryValidationService = {} as unknown;
  resizeVideo = vi.fn().mockResolvedValue(undefined);
  getTempPath = vi.fn((type: string, id: string) => `/tmp/${type}-${id}`);
  cleanupTempFiles = vi.fn();
  removeTempDir = vi.fn();
  executeFFmpeg = vi.fn();
  validateBinary = vi.fn();
  getFFmpegVersion = vi.fn();
  checkFFmpegAvailability = vi.fn();
  processVideo = vi.fn();
  extractThumbnail = vi.fn();
  getVideoInfo = vi.fn();
  convertFormat = vi.fn();
  mergeVideos = vi.fn().mockResolvedValue(undefined);
  mergeVideosWithMusic = vi.fn().mockResolvedValue(undefined);
  mergeVideosWithTransitions = vi.fn().mockResolvedValue(undefined);
  addWatermark = vi.fn();
  trimVideo = vi.fn().mockResolvedValue(undefined);
  compressVideo = vi.fn();
  convertForChannel = vi.fn().mockResolvedValue('output.mp4');
  adjustVolume = vi.fn();
  addSubtitle = vi.fn();
  generatePreview = vi.fn();
  extractAudio = vi.fn();
  replaceAudio = vi.fn();
  rotateVideo = vi.fn();
  cropVideo = vi.fn();
  speedUpVideo = vi.fn();
  slowDownVideo = vi.fn();
  reverseVideo = vi.fn().mockResolvedValue(undefined);
  fadeInOut = vi.fn();
  addTextOverlay = vi.fn().mockResolvedValue(undefined);
  blurVideo = vi.fn();
  sharpenVideo = vi.fn();
  adjustBrightness = vi.fn();
  adjustContrast = vi.fn();
  mirrorVideo = vi.fn().mockResolvedValue(undefined);
  repostVariantVideo = vi.fn().mockResolvedValue(undefined);
  convertToPortrait = vi.fn().mockResolvedValue(undefined);
  convertToGif = vi.fn().mockResolvedValue(undefined);
  addCaptions = vi.fn().mockResolvedValue(undefined);
  convertVideoToAudio = vi.fn().mockResolvedValue(undefined);
  extractFrame = vi.fn().mockResolvedValue(undefined);
  getVideoMetadata = vi.fn().mockResolvedValue({
    codec: 'h264',
    duration: 10,
    format: { duration: '10' },
    fps: 30,
    height: 1080,
    streams: [],
    width: 1920,
  });
  probe = vi.fn().mockResolvedValue({
    format: { duration: '10', size: '1024' },
    streams: [{ codec_type: 'video', height: 1080, width: 1920 }],
  });
}

class MockS3Service {
  deleteFile = vi.fn().mockResolvedValue(undefined);
  uploadFile = vi.fn().mockResolvedValue(undefined);
  downloadFile = vi.fn().mockResolvedValue(undefined);
  downloadFromUrl = vi.fn().mockResolvedValue(undefined);
  generateS3Key = vi.fn((type: string, id: string) => `${type}/${id}.mp4`);
  generateRunScopedKey = vi.fn(
    (scope: string, keyPath: string) => `${scope}/${keyPath}`,
  );
  getPublicUrl = vi.fn((key: string) => `https://s3.amazonaws.com/${key}`);
}

class MockWebSocketService {
  emitProgress = vi.fn();
  emitSuccess = vi.fn();
  emitError = vi.fn();
}

class MockLoggerService {
  log = vi.fn();
  error = vi.fn();
  warn = vi.fn();
  debug = vi.fn();
}

// Helper to create job data
const createMockJobData = (
  overrides: Partial<VideoJobData> = {},
): VideoJobData => ({
  createdAt: new Date(),
  id: 'job-data-123',
  ingredientId: 'test-ingredient-123',
  metadata: {
    websocketUrl: 'ws://localhost',
    ...overrides.metadata,
  },
  organizationId: 'org-123',
  params: {
    height: 1080,
    s3Key: 'input/video.mp4',
    width: 1920,
    ...overrides.params,
  },
  room: 'test-room',
  type: JOB_TYPES.RESIZE_VIDEO as JobType,
  userId: 'user-123',
  ...overrides,
});

// Helper to create mock job
const createMockJob = <T = VideoJobData>(
  name: string,
  data: T,
  id = 'job-123',
  overrides: Partial<Job<T>> = {},
): Job<T> =>
  ({
    attemptsMade: 0,
    data,
    id,
    name,
    opts: { attempts: 3 },
    ...overrides,
  }) as unknown as Job<T>;

describe('VideoProcessor', () => {
  let processor: VideoProcessor;
  let clipperReferenceFrameExtractionService: {
    extract: ReturnType<typeof vi.fn>;
  };
  let hookRemixService: {
    processHookRemix: ReturnType<typeof vi.fn>;
  };
  let ffmpegService: MockFFmpegService;
  let s3Service: MockS3Service;
  let webSocketService: MockWebSocketService;
  let loggerService: MockLoggerService;
  let redisService: RedisService;
  let completionPublisher: { publish: Mock };
  const ytDlpService = {
    downloadVideo: vi.fn().mockResolvedValue('/tmp/audio-test/input.mp4'),
  };

  beforeEach(async () => {
    ffmpegService = new MockFFmpegService();
    s3Service = new MockS3Service();
    webSocketService = new MockWebSocketService();
    loggerService = new MockLoggerService();

    hookRemixService = {
      processHookRemix: vi.fn().mockResolvedValue({ success: true }),
    };

    const mockRedisService = {
      publish: vi.fn().mockResolvedValue(1),
      subscribe: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        {
          provide: 'FFmpegService',
          useValue: ffmpegService,
        },
        {
          provide: 'S3Service',
          useValue: s3Service,
        },
        {
          provide: 'WebSocketService',
          useValue: webSocketService,
        },
        {
          provide: RedisService,
          useValue: mockRedisService,
        },
      ],
    }).compile();

    redisService = module.get(RedisService);
    completionPublisher = { publish: vi.fn().mockResolvedValue(undefined) };

    const videoMergeJobService = new VideoMergeJobService(
      ffmpegService as unknown as never,
      s3Service as unknown as never,
      webSocketService as unknown as never,
      redisService,
      loggerService as unknown as never,
    );
    clipperReferenceFrameExtractionService = {
      extract: vi.fn().mockResolvedValue({
        candidates: [],
        diagnostics: [],
        schemaVersion: 1,
        selectedCandidateId: null,
        status: 'unavailable',
      }),
    };

    // VideoProcessor constructor order: FFmpegService, HookRemixService,
    // VideoMergeJobService, S3Service, WebSocketService,
    // VideoCompletionPublisherService, LoggerService, reference extraction, YtDlpService,
    // ChannelVideoJobService
    const publisher = Object.assign(
      new VideoCompletionPublisherService(
        {} as never,
        loggerService as unknown as never,
      ),
      completionPublisher,
    );
    processor = new VideoProcessor(
      ffmpegService as unknown as never,
      hookRemixService as unknown as never,
      videoMergeJobService,
      s3Service as unknown as never,
      webSocketService as unknown as never,
      publisher,
      loggerService as unknown as never,
      clipperReferenceFrameExtractionService as never,
      ytDlpService as never,
      new ChannelVideoJobService(
        ffmpegService as unknown as never,
        s3Service as unknown as never,
        webSocketService as unknown as never,
        publisher,
        loggerService as unknown as never,
      ),
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  // ==========================================================================
  // Initialization
  // ==========================================================================
  describe('initialization', () => {
    it('should be defined', () => {
      expect(processor).toBeDefined();
    });

    it('should have all required dependencies', () => {
      expect(ffmpegService).toBeDefined();
      expect(s3Service).toBeDefined();
      expect(webSocketService).toBeDefined();
      expect(loggerService).toBeDefined();
      expect(redisService).toBeDefined();
    });
  });

  // ==========================================================================
  // process() - Job Router
  // ==========================================================================
  describe('process', () => {
    it('should route MERGE_VIDEOS job correctly', async () => {
      const data = createMockJobData({
        params: { sourceIds: ['id1', 'id2'] },
      });
      const job = createMockJob(JOB_TYPES.MERGE_VIDEOS, data);

      await processor.process(job);

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('Processing video job'),
      );
    });

    it('should route RESIZE_VIDEO job correctly', async () => {
      const job = createMockJob(JOB_TYPES.RESIZE_VIDEO, createMockJobData());

      await processor.process(job);

      expect(ffmpegService.resizeVideo).toHaveBeenCalled();
    });

    it('should route ADD_CAPTIONS job correctly', async () => {
      const data = createMockJobData({
        params: { captionContent: 'Test captions' },
      });
      const job = createMockJob(
        JOB_TYPES.ADD_CAPTIONS,
        data,
        'raw-cut-caption-clip-1',
      );

      await processor.process(job);

      expect(ffmpegService.addCaptions).toHaveBeenCalled();
    });

    it('should route VIDEO_TO_GIF job correctly', async () => {
      const job = createMockJob(JOB_TYPES.VIDEO_TO_GIF, createMockJobData());

      await processor.process(job);

      expect(ffmpegService.convertToGif).toHaveBeenCalled();
    });

    it('should route REVERSE_VIDEO job correctly', async () => {
      const job = createMockJob(JOB_TYPES.REVERSE_VIDEO, createMockJobData());

      await processor.process(job);

      expect(ffmpegService.reverseVideo).toHaveBeenCalled();
    });

    it('should route MIRROR_VIDEO job correctly', async () => {
      const job = createMockJob(JOB_TYPES.MIRROR_VIDEO, createMockJobData());

      await processor.process(job);

      expect(ffmpegService.mirrorVideo).toHaveBeenCalled();
    });

    it('should route TRIM_VIDEO job correctly', async () => {
      const data = createMockJobData({
        params: { endTime: 10, startTime: 0 },
      });
      const job = createMockJob(JOB_TYPES.TRIM_VIDEO, data);

      await processor.process(job);

      expect(ffmpegService.trimVideo).toHaveBeenCalled();
    });

    it('should route ADD_TEXT_OVERLAY job correctly', async () => {
      const data = createMockJobData({ params: { text: 'Hello' } });
      const job = createMockJob(JOB_TYPES.ADD_TEXT_OVERLAY, data);

      await processor.process(job);

      expect(ffmpegService.addTextOverlay).toHaveBeenCalled();
    });

    it('should route CONVERT_TO_PORTRAIT job correctly', async () => {
      const job = createMockJob(
        JOB_TYPES.CONVERT_TO_PORTRAIT,
        createMockJobData(),
      );

      await processor.process(job);

      expect(ffmpegService.convertToPortrait).toHaveBeenCalled();
    });

    it('should route VIDEO_TO_AUDIO job correctly', async () => {
      const job = createMockJob(JOB_TYPES.VIDEO_TO_AUDIO, createMockJobData());

      await processor.process(job);

      expect(ffmpegService.convertVideoToAudio).toHaveBeenCalled();
    });

    it('should route EXTRACT_FRAMES job correctly', async () => {
      const data = createMockJobData({
        params: { inputPath: '/tmp/input.mp4' },
      });
      const job = createMockJob(JOB_TYPES.EXTRACT_FRAMES, data);

      await processor.process(job);

      expect(ffmpegService.extractFrame).toHaveBeenCalled();
    });

    it('should route EXTRACT_REFERENCE_FRAMES job correctly', async () => {
      const data = createMockJobData({
        params: {
          inputPath: 'https://www.youtube.com/watch?v=test',
          timestamps: [10],
        },
      });
      const job = createMockJob(JOB_TYPES.EXTRACT_REFERENCE_FRAMES, data);

      await processor.process(job);

      expect(
        clipperReferenceFrameExtractionService.extract,
      ).toHaveBeenCalledWith({
        organizationId: 'org-123',
        projectId: 'test-ingredient-123',
        sourceUrl: 'https://www.youtube.com/watch?v=test',
        timestamps: [10],
      });
    });

    it('should route GET_VIDEO_METADATA job correctly', async () => {
      const data = createMockJobData({
        params: { videoPath: '/tmp/input.mp4' },
      });
      const job = createMockJob(JOB_TYPES.GET_VIDEO_METADATA, data);

      await processor.process(job);

      expect(ffmpegService.getVideoMetadata).toHaveBeenCalled();
    });

    it('should throw error for unknown job type', async () => {
      const job = createMockJob('UNKNOWN_JOB_TYPE', createMockJobData());

      await expect(processor.process(job)).rejects.toThrow(
        'Unknown video job type: UNKNOWN_JOB_TYPE',
      );
    });
  });

  // ==========================================================================
  // handleResize
  // ==========================================================================
  describe('handleResize', () => {
    const mockJobData = createMockJobData();
    const mockJob = createMockJob(JOB_TYPES.RESIZE_VIDEO, mockJobData);

    it('should handle resize job successfully', async () => {
      const result = await processor.handleResize(mockJob);

      expect(result).toBeDefined();
      expect(result.success).toBe(true);
      expect(s3Service.downloadFile).toHaveBeenCalled();
      expect(ffmpegService.resizeVideo).toHaveBeenCalled();
      expect(s3Service.uploadFile).toHaveBeenCalled();
      expect(webSocketService.emitSuccess).toHaveBeenCalled();
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          ingredientId: mockJobData.ingredientId,
          status: 'completed',
        }),
      );
    });

    it('should download from URL when inputPath provided', async () => {
      const data = createMockJobData({
        params: {
          inputPath: 'https://example.com/video.mp4',
          s3Key: undefined,
        },
      });
      const job = createMockJob(JOB_TYPES.RESIZE_VIDEO, data);

      await processor.handleResize(job);

      expect(s3Service.downloadFromUrl).toHaveBeenCalled();
    });

    it('should handle errors during resize', async () => {
      const error = new Error('Resize failed');
      s3Service.downloadFile.mockRejectedValue(error);
      const finalJob = createMockJob(
        JOB_TYPES.RESIZE_VIDEO,
        mockJobData,
        'job-123',
        { attemptsMade: 2 },
      );

      await expect(processor.handleResize(finalJob)).rejects.toThrow(
        'Resize failed',
      );

      expect(webSocketService.emitError).toHaveBeenCalled();
      expect(completionPublisher.publish).toHaveBeenCalledTimes(1);
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Resize failed',
          ingredientId: mockJobData.ingredientId,
          status: 'failed',
        }),
      );
    });

    it('does not publish a failed completion before retries are exhausted', async () => {
      s3Service.downloadFile.mockRejectedValue(new Error('Resize failed'));

      await expect(processor.handleResize(mockJob)).rejects.toThrow(
        'Resize failed',
      );

      expect(completionPublisher.publish).not.toHaveBeenCalled();
    });

    it('should emit progress updates during processing', async () => {
      ffmpegService.resizeVideo.mockImplementation(
        (_input, _output, _width, _height, onProgress) => {
          if (onProgress) {
            onProgress({ percent: 50 });
          }
          return Promise.resolve();
        },
      );

      await processor.handleResize(mockJob);

      expect(webSocketService.emitProgress).toHaveBeenCalled();
    });

    it('should cleanup temp files after processing', async () => {
      await processor.handleResize(mockJob);

      expect(ffmpegService.cleanupTempFiles).toHaveBeenCalledWith(
        `/tmp/resize-${mockJobData.ingredientId}/input.mp4`,
      );
    });

    it('should use default dimensions when not provided', async () => {
      const data = createMockJobData({
        params: { height: undefined, s3Key: 'test.mp4', width: undefined },
      });
      const job = createMockJob(JOB_TYPES.RESIZE_VIDEO, data);

      await processor.handleResize(job);

      expect(ffmpegService.resizeVideo).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        1080,
        1920,
        expect.any(Function),
      );
    });
  });

  // ==========================================================================
  // channel conversion
  // ==========================================================================
  describe('channel conversion', () => {
    const channelVideoTarget = {
      audioBitrate: 128_000,
      maxVideoBitrate: 20_000_000,
      maxWidth: 1920,
    };

    it('encodes to the requested limits and stores the copy', async () => {
      const data = createMockJobData({
        params: { channelVideoTarget, s3Key: 'ingredients/videos/source' },
      });

      const result = await processor.process(
        createMockJob(JOB_TYPES.CONVERT_FOR_CHANNEL, data),
      );

      expect(ffmpegService.convertForChannel).toHaveBeenCalledWith(
        expect.stringContaining('input.mp4'),
        expect.stringContaining('output.mp4'),
        channelVideoTarget,
        expect.any(Function),
      );
      expect(result).toMatchObject({ success: true });
      expect(s3Service.uploadFile).toHaveBeenCalled();
    });

    it('fails without storing anything when the encode fails', async () => {
      ffmpegService.convertForChannel.mockRejectedValueOnce(
        new Error('encode failed'),
      );
      const data = createMockJobData({
        params: { channelVideoTarget, s3Key: 'ingredients/videos/source' },
      });

      await expect(
        processor.process(createMockJob(JOB_TYPES.CONVERT_FOR_CHANNEL, data)),
      ).rejects.toThrow('encode failed');
      expect(s3Service.uploadFile).not.toHaveBeenCalled();
    });
  });

  // ==========================================================================
  // handleMerge
  // ==========================================================================
  describe('handleMerge', () => {
    const mockJobData = createMockJobData({
      params: {
        sourceIds: ['source1', 'source2', 'source3'],
      },
    });
    const mockJob = createMockJob(JOB_TYPES.MERGE_VIDEOS, mockJobData);

    it('should merge videos successfully', async () => {
      const result = await processor.handleMerge(mockJob);

      expect(result).toBeDefined();
      expect(result.success).toBe(true);
      expect(s3Service.downloadFile).toHaveBeenCalledTimes(3);
      expect(ffmpegService.mergeVideos).toHaveBeenCalled();
      expect(s3Service.uploadFile).toHaveBeenCalled();
      expect(webSocketService.emitSuccess).toHaveBeenCalled();
    });

    it('should merge videos with music when music param provided', async () => {
      const data = createMockJobData({
        params: {
          isMuteVideoAudio: true,
          music: 'music-id',
          musicVolume: 0.1,
          sourceIds: ['source1', 'source2'],
        },
      });
      const job = createMockJob(JOB_TYPES.MERGE_VIDEOS, data);

      await processor.handleMerge(job);

      expect(s3Service.downloadFile).toHaveBeenCalledTimes(3); // 2 videos + 1 music
      expect(ffmpegService.mergeVideosWithMusic).toHaveBeenCalled();
    });

    it('should merge videos with transitions when transition param provided', async () => {
      const data = createMockJobData({
        params: {
          sourceIds: ['source1', 'source2'],
          transition: VideoTransition.FADE,
          transitionDuration: 0.5,
        },
      });
      const job = createMockJob(JOB_TYPES.MERGE_VIDEOS, data);

      await processor.handleMerge(job);

      expect(ffmpegService.mergeVideosWithTransitions).toHaveBeenCalled();
    });

    it('should not use transition when set to none', async () => {
      const data = createMockJobData({
        params: {
          sourceIds: ['source1', 'source2'],
          transition: VideoTransition.NONE,
        },
      });
      const job = createMockJob(JOB_TYPES.MERGE_VIDEOS, data);

      await processor.handleMerge(job);

      expect(ffmpegService.mergeVideos).toHaveBeenCalled();
      expect(ffmpegService.mergeVideosWithTransitions).not.toHaveBeenCalled();
    });

    it('should resize after merge when isResizeEnabled is true', async () => {
      const data = createMockJobData({
        params: {
          height: 1920,
          isResizeEnabled: true,
          sourceIds: ['source1', 'source2'],
          width: 1080,
        },
      });
      const job = createMockJob(JOB_TYPES.MERGE_VIDEOS, data);

      await processor.handleMerge(job);

      expect(ffmpegService.convertToPortrait).toHaveBeenCalled();
    });

    it('should handle music download failure gracefully', async () => {
      const data = createMockJobData({
        params: {
          music: 'music-id',
          sourceIds: ['source1', 'source2'],
        },
      });
      const job = createMockJob(JOB_TYPES.MERGE_VIDEOS, data);

      // First 2 calls for videos succeed, 3rd for music fails
      s3Service.downloadFile
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('Music not found'));

      await processor.handleMerge(job);

      // Should continue with merge without music
      expect(ffmpegService.mergeVideos).toHaveBeenCalled();
      expect(ffmpegService.mergeVideosWithMusic).not.toHaveBeenCalled();
    });

    it('should handle merge errors', async () => {
      const error = new Error('Merge failed');
      ffmpegService.mergeVideos.mockRejectedValue(error);

      await expect(processor.handleMerge(mockJob)).rejects.toThrow(
        'Merge failed',
      );

      expect(webSocketService.emitError).toHaveBeenCalled();
      expect(redisService.publish).toHaveBeenCalledWith(
        'background-task-update',
        expect.objectContaining({
          status: 'failed',
        }),
      );
    });

    it('should emit background task updates', async () => {
      await processor.handleMerge(mockJob);

      expect(redisService.publish).toHaveBeenCalledWith(
        'background-task-update',
        expect.objectContaining({
          status: 'processing',
        }),
      );
      expect(redisService.publish).toHaveBeenCalledWith(
        'background-task-update',
        expect.objectContaining({
          status: 'completed',
        }),
      );
    });

    it('should skip background task updates when no userId', async () => {
      const data = createMockJobData({
        userId: undefined as unknown as string,
        params: { sourceIds: ['source1'] },
      });
      const job = createMockJob(JOB_TYPES.MERGE_VIDEOS, data);

      await processor.handleMerge(job);

      // Should not emit background task updates
      expect(redisService.publish).not.toHaveBeenCalledWith(
        'background-task-update',
        expect.anything(),
      );
    });
  });

  // ==========================================================================
  // handleAddCaptions
  // ==========================================================================
  describe('handleAddCaptions', () => {
    it('should add captions successfully', async () => {
      const data = createMockJobData({
        params: { captionContent: '1\n00:00:00,000 --> 00:00:05,000\nHello' },
      });
      const job = createMockJob(
        JOB_TYPES.ADD_CAPTIONS,
        data,
        'raw-cut-caption-clip-1',
      );

      const result = await processor.handleAddCaptions(job);

      expect(result.success).toBe(true);
      expect(result).toEqual(
        expect.objectContaining({
          jobId: 'raw-cut-caption-clip-1',
          jobType: JOB_TYPES.ADD_CAPTIONS,
          url: expect.any(String),
        }),
      );
      expect(ffmpegService.addCaptions).toHaveBeenCalled();
      expect(webSocketService.emitSuccess).toHaveBeenCalled();
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          ingredientId: data.ingredientId,
          result: expect.objectContaining({
            jobId: 'raw-cut-caption-clip-1',
            jobType: JOB_TYPES.ADD_CAPTIONS,
          }),
          status: 'completed',
        }),
      );
    });

    it('reports the size of the captioned file it uploaded', async () => {
      const data = createMockJobData({
        params: { captionContent: '1\n00:00:00,000 --> 00:00:05,000\nHello' },
      });

      const result = await processor.handleAddCaptions(
        createMockJob(JOB_TYPES.ADD_CAPTIONS, data, 'captions-1'),
      );

      expect(result.size).toBe(4096);
    });

    it('mutes the captioned output when asked', async () => {
      const data = createMockJobData({
        params: {
          captionContent: '1\n00:00:00,000 --> 00:00:05,000\nHello',
          isMuteVideoAudio: true,
        },
      });

      await processor.handleAddCaptions(
        createMockJob(JOB_TYPES.ADD_CAPTIONS, data, 'captions-1'),
      );

      expect(ffmpegService.addCaptions).toHaveBeenCalledWith(
        expect.stringContaining('input.mp4'),
        expect.stringContaining('output.mp4'),
        expect.stringContaining('captions.srt'),
        expect.any(Function),
        { muteVideoAudio: true },
      );
    });

    it('only strips audio when muting without captions', async () => {
      const data = createMockJobData({
        params: { captionContent: '', isMuteVideoAudio: true },
      });

      await processor.handleAddCaptions(
        createMockJob(JOB_TYPES.ADD_CAPTIONS, data, 'captions-1'),
      );

      expect(ffmpegService.addCaptions).toHaveBeenCalledWith(
        expect.stringContaining('input.mp4'),
        expect.stringContaining('output.mp4'),
        undefined,
        expect.any(Function),
        { muteVideoAudio: true },
      );
    });

    it('should handle caption errors', async () => {
      const data = createMockJobData({ params: { captionContent: '' } });
      const job = createMockJob(
        JOB_TYPES.ADD_CAPTIONS,
        data,
        'raw-cut-caption-clip-1',
        { attemptsMade: 2 },
      );
      ffmpegService.addCaptions.mockRejectedValue(new Error('Caption failed'));

      await expect(processor.handleAddCaptions(job)).rejects.toThrow();
      expect(webSocketService.emitError).toHaveBeenCalled();
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          ingredientId: data.ingredientId,
          result: expect.objectContaining({
            jobId: 'raw-cut-caption-clip-1',
            jobType: JOB_TYPES.ADD_CAPTIONS,
          }),
          status: 'failed',
        }),
      );
    });

    it('does not publish a failed completion before retries are exhausted', async () => {
      const data = createMockJobData({ params: { captionContent: '' } });
      const job = createMockJob(
        JOB_TYPES.ADD_CAPTIONS,
        data,
        'raw-cut-caption-clip-1',
      );
      ffmpegService.addCaptions.mockRejectedValue(new Error('Caption failed'));

      await expect(processor.handleAddCaptions(job)).rejects.toThrow();

      expect(completionPublisher.publish).not.toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failed' }),
      );
    });

    it('does not publish ordinary ingredient caption jobs as raw-cut completions', async () => {
      const data = createMockJobData({
        params: { captionContent: '1\n00:00:00,000 --> 00:00:05,000\nHello' },
      });
      const job = createMockJob(JOB_TYPES.ADD_CAPTIONS, data);

      await processor.handleAddCaptions(job);

      expect(completionPublisher.publish).not.toHaveBeenCalledWith(
        expect.anything(),
      );
    });
  });

  // ==========================================================================
  // handleVideoToGif
  // ==========================================================================
  describe('handleVideoToGif', () => {
    it('should convert video to gif successfully', async () => {
      const data = createMockJobData({
        params: { fps: 15, width: 480 },
      });
      const job = createMockJob(JOB_TYPES.VIDEO_TO_GIF, data);

      const result = await processor.handleVideoToGif(job);

      expect(result.success).toBe(true);
      expect(ffmpegService.convertToGif).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        { fps: 15, width: 480 },
        expect.any(Function),
      );
      expect(s3Service.generateS3Key).toHaveBeenCalledWith(
        'gifs',
        expect.any(String),
      );
      expect(s3Service.uploadFile).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        'image/gif',
      );
    });

    it('should handle gif conversion errors', async () => {
      const job = createMockJob(JOB_TYPES.VIDEO_TO_GIF, createMockJobData());
      ffmpegService.convertToGif.mockRejectedValue(new Error('GIF failed'));

      await expect(processor.handleVideoToGif(job)).rejects.toThrow(
        'GIF failed',
      );
      expect(webSocketService.emitError).toHaveBeenCalled();
    });
  });

  // ==========================================================================
  // handleReverse
  // ==========================================================================
  describe('handleReverse', () => {
    it('should reverse video successfully', async () => {
      const job = createMockJob(JOB_TYPES.REVERSE_VIDEO, createMockJobData());

      const result = await processor.handleReverse(job);

      expect(result.success).toBe(true);
      expect(ffmpegService.reverseVideo).toHaveBeenCalled();
      expect(ffmpegService.cleanupTempFiles).toHaveBeenCalledWith(
        expect.stringMatching(/reverse-.*\/input\.mp4$/),
      );
    });

    it('should handle reverse errors', async () => {
      const job = createMockJob(JOB_TYPES.REVERSE_VIDEO, createMockJobData());
      ffmpegService.reverseVideo.mockRejectedValue(new Error('Reverse failed'));

      await expect(processor.handleReverse(job)).rejects.toThrow(
        'Reverse failed',
      );
    });
  });

  // ==========================================================================
  // Durable completion of reverse, mirror and text overlay (#10881)
  // ==========================================================================
  describe.each([
    {
      handler: 'handleReverse',
      mock: () => ffmpegService.reverseVideo,
      type: JOB_TYPES.REVERSE_VIDEO,
    },
    {
      handler: 'handleMirror',
      mock: () => ffmpegService.mirrorVideo,
      type: JOB_TYPES.MIRROR_VIDEO,
    },
    {
      handler: 'handleTextOverlay',
      mock: () => ffmpegService.addTextOverlay,
      type: JOB_TYPES.ADD_TEXT_OVERLAY,
    },
  ] as const)('$handler queues its completion', ({ handler, mock, type }) => {
    it('stores the completed event so an API restart cannot lose it', async () => {
      const data = createMockJobData({ params: { text: 'Hi' } });

      await processor[handler](createMockJob(type, data));

      expect(completionPublisher.publish).toHaveBeenCalledTimes(1);
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          ingredientId: data.ingredientId,
          organizationId: data.organizationId,
          result: expect.objectContaining({ s3Key: expect.any(String) }),
          status: 'completed',
          userId: data.userId,
        }),
      );
    });

    it('fails the job again when the completed event was not stored', async () => {
      completionPublisher.publish.mockRejectedValueOnce(
        new Error('redis down'),
      );

      await expect(
        processor[handler](createMockJob(type, createMockJobData())),
      ).rejects.toThrow('redis down');
    });

    it('queues one failed event, on the last attempt only', async () => {
      const data = createMockJobData();
      mock().mockRejectedValue(new Error('ffmpeg failed'));

      await expect(
        processor[handler](createMockJob(type, data)),
      ).rejects.toThrow('ffmpeg failed');
      expect(completionPublisher.publish).not.toHaveBeenCalled();

      await expect(
        processor[handler](
          createMockJob(type, data, 'job-123', { attemptsMade: 2 }),
        ),
      ).rejects.toThrow('ffmpeg failed');
      expect(completionPublisher.publish).toHaveBeenCalledTimes(1);
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'ffmpeg failed',
          ingredientId: data.ingredientId,
          status: 'failed',
        }),
      );
    });
  });

  // ==========================================================================
  // handleMirror
  // ==========================================================================
  describe('handleMirror', () => {
    it('should mirror video successfully', async () => {
      const job = createMockJob(JOB_TYPES.MIRROR_VIDEO, createMockJobData());

      const result = await processor.handleMirror(job);

      expect(result.success).toBe(true);
      expect(ffmpegService.mirrorVideo).toHaveBeenCalled();
      expect(ffmpegService.cleanupTempFiles).toHaveBeenCalledWith(
        expect.stringMatching(/mirror-.*\/input\.mp4$/),
      );
    });

    it('should handle mirror errors', async () => {
      const job = createMockJob(JOB_TYPES.MIRROR_VIDEO, createMockJobData());
      ffmpegService.mirrorVideo.mockRejectedValue(new Error('Mirror failed'));

      await expect(processor.handleMirror(job)).rejects.toThrow(
        'Mirror failed',
      );
    });
  });

  describe('handleRepostVariant', () => {
    it('passes the picked changes to the encode and cleans up', async () => {
      const job = createMockJob(
        JOB_TYPES.REPOST_VARIANT_VIDEO,
        createMockJobData({
          params: {
            isMirrored: true,
            speed: 1.1,
            trimStartSeconds: 2,
            zoom: 1.05,
          },
        }),
      );

      const result = await processor.handleRepostVariant(job);

      expect(result.success).toBe(true);
      expect(ffmpegService.repostVariantVideo).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        { isMirrored: true, speed: 1.1, trimStartSeconds: 2, zoom: 1.05 },
        expect.any(Function),
      );
      expect(ffmpegService.cleanupTempFiles).toHaveBeenCalledWith(
        expect.stringMatching(/repost-variant-.*\/input\.mp4$/),
      );
    });

    it('fails the job when the encode fails', async () => {
      const job = createMockJob(
        JOB_TYPES.REPOST_VARIANT_VIDEO,
        createMockJobData({ params: { isMirrored: true } }),
      );
      ffmpegService.repostVariantVideo.mockRejectedValue(
        new Error('Pick at least one change'),
      );

      await expect(processor.handleRepostVariant(job)).rejects.toThrow(
        'Pick at least one change',
      );
    });
  });

  // ==========================================================================
  // output file lifetime
  // ==========================================================================
  describe('output file lifetime', () => {
    // The API reads `outputPath` from the job result and uploads that file
    // after the worker has returned, then deletes it. The worker must not
    // remove the job directory first: the API upload failed with ENOENT.
    const handlers = [
      {
        encode: 'resizeVideo',
        handler: 'handleResize',
        type: JOB_TYPES.RESIZE_VIDEO,
      },
      {
        encode: 'reverseVideo',
        handler: 'handleReverse',
        type: JOB_TYPES.REVERSE_VIDEO,
      },
      {
        encode: 'mirrorVideo',
        handler: 'handleMirror',
        type: JOB_TYPES.MIRROR_VIDEO,
      },
      {
        encode: 'repostVariantVideo',
        handler: 'handleRepostVariant',
        type: JOB_TYPES.REPOST_VARIANT_VIDEO,
      },
      {
        encode: 'convertToPortrait',
        handler: 'handlePortraitConversion',
        type: JOB_TYPES.CONVERT_TO_PORTRAIT,
      },
    ] as const;

    it.each(handlers)(
      '$handler leaves output.mp4 on disk for the API upload and removes the input',
      async ({ encode, handler, type }) => {
        const realFs =
          await vi.importActual<typeof import('node:fs')>('node:fs');
        const dir = realFs.mkdtempSync(path.join(os.tmpdir(), 'output-life-'));
        const input = path.join(dir, 'input.mp4');
        const output = path.join(dir, 'output.mp4');

        ffmpegService.getTempPath.mockReturnValue(dir);
        const writeInput = (_source: string, target: string): Promise<void> => {
          realFs.writeFileSync(target, 'input');
          return Promise.resolve();
        };
        s3Service.downloadFile.mockImplementation(writeInput);
        s3Service.downloadFromUrl.mockImplementation(writeInput);
        ffmpegService[encode].mockImplementation(
          (_input: string, target: string) => {
            realFs.writeFileSync(target, 'encoded');
            return Promise.resolve();
          },
        );
        // Same effect as the real `removeTempDir`: the whole job directory,
        // output.mp4 included, is gone as soon as it is called.
        ffmpegService.removeTempDir.mockImplementation(() => {
          realFs.rmSync(dir, { force: true, recursive: true });
        });
        ffmpegService.cleanupTempFiles.mockImplementation(
          (...files: string[]) => {
            for (const file of files) {
              realFs.rmSync(file, { force: true });
            }
            return Promise.resolve();
          },
        );

        try {
          const result = await processor[handler](
            createMockJob(type, createMockJobData()),
          );

          expect(result.outputPath).toBe(output);
          expect(realFs.existsSync(output)).toBe(true);
          expect(realFs.existsSync(input)).toBe(false);
        } finally {
          realFs.rmSync(dir, { force: true, recursive: true });
        }
      },
    );
  });

  // ==========================================================================
  // handleTrim
  // ==========================================================================
  describe('handleTrim', () => {
    it('should trim video successfully', async () => {
      const data = createMockJobData({
        params: { endTime: 15, startTime: 5 },
      });
      const job = createMockJob(JOB_TYPES.TRIM_VIDEO, data);

      const result = await processor.handleTrim(job);

      expect(result.success).toBe(true);
      expect(ffmpegService.trimVideo).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        5,
        10, // duration = endTime - startTime
        expect.any(Function),
      );
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          result: expect.objectContaining({
            duration: 10,
            endTime: 15,
            startTime: 5,
          }),
          status: 'completed',
        }),
      );
    });

    it('should throw error for duration less than 2 seconds', async () => {
      const data = createMockJobData({
        params: { endTime: 1, startTime: 0 },
      });
      const job = createMockJob(JOB_TYPES.TRIM_VIDEO, data);

      await expect(processor.handleTrim(job)).rejects.toThrow(
        'Trim duration must be between 2 and 15 seconds',
      );
    });

    it('should throw error for duration more than 15 seconds', async () => {
      const data = createMockJobData({
        params: { endTime: 20, startTime: 0 },
      });
      const job = createMockJob(JOB_TYPES.TRIM_VIDEO, data);

      await expect(processor.handleTrim(job)).rejects.toThrow(
        'Trim duration must be between 2 and 15 seconds',
      );
    });

    it('should use default startTime of 0 when not provided', async () => {
      const data = createMockJobData({
        params: { endTime: 10, startTime: undefined },
      });
      const job = createMockJob(JOB_TYPES.TRIM_VIDEO, data);

      await processor.handleTrim(job);

      expect(ffmpegService.trimVideo).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        0,
        10,
        expect.any(Function),
      );
    });
  });

  // ==========================================================================
  // handleClipTrim
  // ==========================================================================
  describe('handleClipTrim', () => {
    it('should trim an out-of-range (30s) duration successfully and return url + s3Key', async () => {
      const data = createMockJobData({
        params: { endTime: 40, startTime: 10 },
      });
      const job = createMockJob(
        JOB_TYPES.CLIP_TRIM,
        data,
        'raw-cut-trim-clip-1',
      );

      const result = await processor.handleClipTrim(job);

      expect(result.success).toBe(true);
      expect(result.s3Key).toBeDefined();
      expect(result.url).toBeDefined();
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          result: expect.objectContaining({
            jobId: 'raw-cut-trim-clip-1',
            jobType: JOB_TYPES.CLIP_TRIM,
          }),
          status: 'completed',
        }),
      );
      expect(ffmpegService.trimVideo).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        10,
        30, // duration = endTime - startTime
        expect.any(Function),
      );
    });

    it('does not publish a failed trim completion before retries are exhausted', async () => {
      const data = createMockJobData({
        params: { endTime: 40, startTime: 10 },
      });
      const job = createMockJob(
        JOB_TYPES.CLIP_TRIM,
        data,
        'raw-cut-trim-clip-1',
      );
      ffmpegService.trimVideo.mockRejectedValueOnce(
        new Error('Clip trim failed'),
      );

      await expect(processor.handleClipTrim(job)).rejects.toThrow();

      expect(completionPublisher.publish).not.toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failed' }),
      );
    });

    it('should not throw the trim duration guard error for out-of-range durations', async () => {
      const data = createMockJobData({
        params: { endTime: 40, startTime: 10 },
      });
      const job = createMockJob(JOB_TYPES.CLIP_TRIM, data);

      const result = await processor.handleClipTrim(job);

      expect(result.success).toBe(true);
    });

    it('should download input and upload the trimmed output via mocked services', async () => {
      const data = createMockJobData({
        params: { endTime: 40, s3Key: 'source-video-key', startTime: 10 },
      });
      const job = createMockJob(JOB_TYPES.CLIP_TRIM, data);

      await processor.handleClipTrim(job);

      expect(s3Service.downloadFile).toHaveBeenCalled();
      expect(s3Service.uploadFile).toHaveBeenCalled();
      expect(s3Service.getPublicUrl).toHaveBeenCalled();
    });

    it('should download from URL when inputPath provided instead of s3Key', async () => {
      const data = createMockJobData({
        params: {
          endTime: 40,
          inputPath: 'https://example.com/video.mp4',
          s3Key: undefined,
          startTime: 10,
        },
      });
      const job = createMockJob(JOB_TYPES.CLIP_TRIM, data);

      await processor.handleClipTrim(job);

      expect(s3Service.downloadFromUrl).toHaveBeenCalled();
    });

    it('should cleanup temp files after processing', async () => {
      const data = createMockJobData({
        params: { endTime: 40, startTime: 10 },
      });
      const job = createMockJob(JOB_TYPES.CLIP_TRIM, data);

      await processor.handleClipTrim(job);

      expect(ffmpegService.removeTempDir).toHaveBeenCalledWith(
        'clip-trim',
        data.ingredientId,
      );
    });

    it('should handle errors during clip trim', async () => {
      const data = createMockJobData({
        params: { endTime: 40, startTime: 10 },
      });
      const job = createMockJob(
        JOB_TYPES.CLIP_TRIM,
        data,
        'raw-cut-trim-clip-1',
        { attemptsMade: 2 },
      );
      const error = new Error('Clip trim failed');
      ffmpegService.trimVideo.mockRejectedValueOnce(error);

      await expect(processor.handleClipTrim(job)).rejects.toThrow(
        'Clip trim failed',
      );
      expect(webSocketService.emitError).toHaveBeenCalled();
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          result: expect.objectContaining({
            jobId: 'raw-cut-trim-clip-1',
            jobType: JOB_TYPES.CLIP_TRIM,
          }),
          status: 'failed',
        }),
      );
    });
  });

  // ==========================================================================
  // handleTextOverlay
  // ==========================================================================
  describe('handleTextOverlay', () => {
    it('should add text overlay successfully', async () => {
      const data = createMockJobData({
        params: { position: 'top', text: 'Hello World' },
      });
      const job = createMockJob(JOB_TYPES.ADD_TEXT_OVERLAY, data);

      const result = await processor.handleTextOverlay(job);

      expect(result.success).toBe(true);
      expect(ffmpegService.addTextOverlay).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        'Hello World',
        {
          fontFile: expect.stringContaining('montserrat-bold.ttf'),
          position: 'top',
        },
        expect.any(Function),
      );
    });

    it('should use default position when not provided', async () => {
      const data = createMockJobData({
        params: { text: 'Test' },
      });
      const job = createMockJob(JOB_TYPES.ADD_TEXT_OVERLAY, data);

      await processor.handleTextOverlay(job);

      expect(ffmpegService.addTextOverlay).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        'Test',
        {
          fontFile: expect.stringContaining('montserrat-bold.ttf'),
          position: 'bottom',
        },
        expect.any(Function),
      );
    });

    it('should render the overlay in the requested font', async () => {
      const data = createMockJobData({
        params: { fontFamily: 'poppins-bold', text: 'Hi' },
      });
      const job = createMockJob(JOB_TYPES.ADD_TEXT_OVERLAY, data);

      await processor.handleTextOverlay(job);

      expect(ffmpegService.addTextOverlay).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        'Hi',
        expect.objectContaining({
          fontFile: expect.stringContaining('poppins-bold.ttf'),
        }),
        expect.any(Function),
      );
    });

    it('should fall back to the default font for an unknown key', async () => {
      const data = createMockJobData({
        params: { fontFamily: '../../etc/passwd', text: 'Hi' },
      });
      const job = createMockJob(JOB_TYPES.ADD_TEXT_OVERLAY, data);

      await processor.handleTextOverlay(job);

      expect(ffmpegService.addTextOverlay).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        'Hi',
        expect.objectContaining({
          fontFile: expect.stringContaining('montserrat-bold.ttf'),
        }),
        expect.any(Function),
      );
    });

    it('should handle empty text', async () => {
      const data = createMockJobData({
        params: { text: undefined },
      });
      const job = createMockJob(JOB_TYPES.ADD_TEXT_OVERLAY, data);

      await processor.handleTextOverlay(job);

      expect(ffmpegService.addTextOverlay).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        '',
        expect.any(Object),
        expect.any(Function),
      );
    });
  });

  // ==========================================================================
  // handlePortraitConversion
  // ==========================================================================
  describe('handlePortraitConversion', () => {
    it('should convert to portrait successfully', async () => {
      const data = createMockJobData({
        params: { height: 1920, width: 1080 },
      });
      const job = createMockJob(JOB_TYPES.CONVERT_TO_PORTRAIT, data);

      const result = await processor.handlePortraitConversion(job);

      expect(result.success).toBe(true);
      expect(ffmpegService.convertToPortrait).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        { height: 1920, width: 1080 },
        expect.any(Function),
        undefined,
      );
    });

    it('should use default dimensions when not provided', async () => {
      const data = createMockJobData({
        params: { height: undefined, width: undefined },
      });
      const job = createMockJob(JOB_TYPES.CONVERT_TO_PORTRAIT, data);

      await processor.handlePortraitConversion(job);

      expect(ffmpegService.convertToPortrait).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        { height: 1920, width: 1080 },
        expect.any(Function),
        undefined,
      );
    });

    it('publishes deterministic raw-cut portrait completion metadata', async () => {
      const data = createMockJobData({
        params: {
          framingMode: 'contain-blur',
          height: 1920,
          width: 1080,
        },
      });
      const job = createMockJob(
        JOB_TYPES.CONVERT_TO_PORTRAIT,
        data,
        'raw-cut-frame-clip-1',
      );

      await processor.handlePortraitConversion(job);

      expect(ffmpegService.convertToPortrait).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        { height: 1920, width: 1080 },
        expect.any(Function),
        'contain-blur',
      );
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          result: expect.objectContaining({
            jobId: 'raw-cut-frame-clip-1',
            jobType: JOB_TYPES.CONVERT_TO_PORTRAIT,
          }),
          status: 'completed',
        }),
      );
    });

    it('should handle portrait conversion errors', async () => {
      const job = createMockJob(
        JOB_TYPES.CONVERT_TO_PORTRAIT,
        createMockJobData(),
      );
      ffmpegService.convertToPortrait.mockRejectedValue(
        new Error('Portrait failed'),
      );

      await expect(processor.handlePortraitConversion(job)).rejects.toThrow(
        'Portrait failed',
      );
      expect(webSocketService.emitError).toHaveBeenCalled();
    });
  });

  // ==========================================================================
  // handleVideoToAudio
  // ==========================================================================
  describe('handleVideoToAudio', () => {
    it('should convert video to audio successfully', async () => {
      const job = createMockJob(JOB_TYPES.VIDEO_TO_AUDIO, createMockJobData());

      const result = await processor.handleVideoToAudio(job);

      expect(result.success).toBe(true);
      expect(result.url).toBeDefined();
      expect(ffmpegService.convertVideoToAudio).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        {
          audioBitrate: '128k',
          audioCodec: 'libmp3lame',
          format: 'mp3',
        },
      );
      expect(s3Service.generateS3Key).toHaveBeenCalledWith(
        'audio',
        expect.any(String),
      );
      expect(s3Service.uploadFile).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        'audio/mpeg',
      );
    });

    it('materializes a YouTube source before extracting audio', async () => {
      const data = createMockJobData({
        params: {
          inputPath: 'https://www.youtube.com/watch?v=test',
          s3Key: undefined,
        },
      });
      const job = createMockJob(JOB_TYPES.VIDEO_TO_AUDIO, data);

      const result = await processor.handleVideoToAudio(job);

      expect(ytDlpService.downloadVideo).toHaveBeenCalledWith(
        data.params.inputPath,
        expect.stringContaining('input.mp4'),
      );
      expect(result).toEqual(
        expect.objectContaining({
          sourceDurationSeconds: 10,
          sourceS3Key: expect.any(String),
          sourceUrl: expect.stringContaining('https://'),
        }),
      );
      expect(s3Service.downloadFromUrl).not.toHaveBeenCalled();
    });

    it('stores a remote non-YouTube source when the caller asks to materialize it', async () => {
      const data = createMockJobData({
        params: {
          inputPath: 'https://media.argil.test/videos/library-video.mp4',
          materializeSource: true,
          s3Key: undefined,
        },
      });
      const job = createMockJob(JOB_TYPES.VIDEO_TO_AUDIO, data);

      const result = await processor.handleVideoToAudio(job);

      expect(s3Service.downloadFromUrl).toHaveBeenCalledWith(
        'https://media.argil.test/videos/library-video.mp4',
        expect.stringContaining('input.mp4'),
        10 * 1024 * 1024 * 1024,
      );
      expect(s3Service.uploadFile).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining('input.mp4'),
        'video/mp4',
      );
      expect(result).toEqual(
        expect.objectContaining({
          sourceS3Key: expect.any(String),
          sourceUrl: expect.stringContaining('https://'),
        }),
      );
      expect(ytDlpService.downloadVideo).not.toHaveBeenCalled();
    });

    it('fails an oversized materialization before upload or audio conversion and cleans scratch files', async () => {
      s3Service.downloadFromUrl.mockRejectedValueOnce(
        new Error('Media download exceeds size limit'),
      );
      const job = createMockJob(
        JOB_TYPES.VIDEO_TO_AUDIO,
        createMockJobData({
          params: {
            inputPath: 'https://media.example.com/source.mp4',
            materializeSource: true,
            s3Key: undefined,
          },
        }),
      );
      await expect(processor.handleVideoToAudio(job)).rejects.toThrow(
        'size limit',
      );
      expect(s3Service.uploadFile).not.toHaveBeenCalled();
      expect(ffmpegService.convertVideoToAudio).not.toHaveBeenCalled();
      expect(ffmpegService.removeTempDir).toHaveBeenCalled();
      expect(webSocketService.emitError).toHaveBeenCalled();
    });

    it('never touches the Library asset key when a materialized run fails', async () => {
      ffmpegService.convertVideoToAudio.mockRejectedValueOnce(
        new Error('Audio extraction failed'),
      );
      const job = createMockJob(
        JOB_TYPES.VIDEO_TO_AUDIO,
        createMockJobData({
          params: {
            inputPath: 'https://media.argil.test/videos/library-video.mp4',
            materializeSource: true,
            s3Key: undefined,
          },
        }),
      );

      await expect(processor.handleVideoToAudio(job)).rejects.toThrow(
        'Audio extraction failed',
      );

      const ownedKey = 'videos/test-ingredient-123.mp4';
      expect(s3Service.uploadFile).not.toHaveBeenCalledWith(
        ownedKey,
        expect.anything(),
        expect.anything(),
      );
      expect(s3Service.deleteFile).not.toHaveBeenCalledWith(ownedKey);
      expect(s3Service.deleteFile).toHaveBeenCalledWith(
        expect.stringMatching(
          /^clipper-sources\/org-123\/test-ingredient-123\/[\w-]+\/source\.mp4$/,
        ),
      );
    });

    it('does not store a remote source unless asked to', async () => {
      const job = createMockJob(
        JOB_TYPES.VIDEO_TO_AUDIO,
        createMockJobData({
          params: {
            inputPath: 'https://media.argil.test/videos/library-video.mp4',
            s3Key: undefined,
          },
        }),
      );

      const result = await processor.handleVideoToAudio(job);

      expect(result.sourceS3Key).toBeUndefined();
      expect(s3Service.uploadFile).not.toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        'video/mp4',
      );
    });

    it('rejects a YouTube source beyond the six-hour policy before upload', async () => {
      ffmpegService.getVideoMetadata.mockResolvedValueOnce({
        codec: 'h264',
        duration: 6 * 60 * 60 + 1,
        format: { duration: String(6 * 60 * 60 + 1) },
        fps: 30,
        height: 720,
        streams: [],
        width: 1280,
      });
      const job = createMockJob(
        JOB_TYPES.VIDEO_TO_AUDIO,
        createMockJobData({
          params: {
            inputPath: 'https://youtu.be/too-long',
            s3Key: undefined,
          },
        }),
      );

      await expect(processor.handleVideoToAudio(job)).rejects.toThrow(
        'Clip sources may be up to 6 hours long.',
      );
      expect(s3Service.uploadFile).not.toHaveBeenCalled();
      expect(ffmpegService.convertVideoToAudio).not.toHaveBeenCalled();
    });

    it('refuses a YouTube source over the limit the caller set, before upload', async () => {
      ffmpegService.getVideoMetadata.mockResolvedValueOnce({
        codec: 'h264',
        duration: 61 * 60,
        format: { duration: String(61 * 60) },
        fps: 30,
        height: 720,
        streams: [],
        width: 1280,
      });
      const job = createMockJob(
        JOB_TYPES.VIDEO_TO_AUDIO,
        createMockJobData({
          params: {
            inputPath: 'https://youtu.be/over-the-free-limit',
            maxDurationSeconds: 60 * 60,
            s3Key: undefined,
          },
        }),
      );

      await expect(processor.handleVideoToAudio(job)).rejects.toThrow(
        'This video is longer than 60 minutes. Pick a shorter one.',
      );
      expect(s3Service.uploadFile).not.toHaveBeenCalled();
    });

    it('deletes uploaded source and local files when audio extraction fails', async () => {
      ffmpegService.convertVideoToAudio.mockRejectedValueOnce(
        new Error('Audio extraction failed'),
      );
      const job = createMockJob(
        JOB_TYPES.VIDEO_TO_AUDIO,
        createMockJobData({
          params: {
            inputPath: 'https://youtu.be/extraction-failure',
            s3Key: undefined,
          },
        }),
      );

      await expect(processor.handleVideoToAudio(job)).rejects.toThrow(
        'Audio extraction failed',
      );

      expect(s3Service.deleteFile).toHaveBeenCalledWith(
        'videos/test-ingredient-123.mp4',
      );
      expect(ffmpegService.removeTempDir).toHaveBeenCalledWith(
        'audio',
        expect.any(String),
      );
    });

    it('preserves the extraction failure when orphan cleanup also fails', async () => {
      ffmpegService.convertVideoToAudio.mockRejectedValueOnce(
        new Error('Audio extraction failed'),
      );
      s3Service.deleteFile.mockRejectedValueOnce(new Error('S3 unavailable'));
      const job = createMockJob(
        JOB_TYPES.VIDEO_TO_AUDIO,
        createMockJobData({
          params: {
            inputPath: 'https://youtu.be/cleanup-failure',
            s3Key: undefined,
          },
        }),
      );

      await expect(processor.handleVideoToAudio(job)).rejects.toThrow(
        'Audio extraction failed',
      );
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to delete orphaned YouTube source'),
      );
    });

    it('should use custom audio options when provided', async () => {
      const data = createMockJobData({
        params: {
          audioBitrate: '256k',
          audioCodec: 'aac',
          audioFormat: 'm4a',
        },
      });
      const job = createMockJob(JOB_TYPES.VIDEO_TO_AUDIO, data);

      await processor.handleVideoToAudio(job);

      expect(ffmpegService.convertVideoToAudio).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        {
          audioBitrate: '256k',
          audioCodec: 'aac',
          format: 'm4a',
        },
      );
    });
  });

  // ==========================================================================
  // handleExtractFrames
  // ==========================================================================
  describe('handleExtractFrames', () => {
    it('should extract frames successfully', async () => {
      const data = createMockJobData({
        params: { inputPath: '/tmp/video.mp4' },
      });
      const job = createMockJob(JOB_TYPES.EXTRACT_FRAMES, data);

      const result = await processor.handleExtractFrames(job);

      expect(result.success).toBe(true);
      expect(result.frameCount).toBe(5);
      expect(ffmpegService.extractFrame).toHaveBeenCalledTimes(5);
    });

    it('should use custom output directory when provided', async () => {
      const data = createMockJobData({
        params: { inputPath: '/tmp/video.mp4', outputDir: '/custom/output' },
      });
      const job = createMockJob(JOB_TYPES.EXTRACT_FRAMES, data);

      const result = await processor.handleExtractFrames(job);

      expect(result.outputPath).toBe('/custom/output');
    });

    it('should handle frame extraction errors', async () => {
      const data = createMockJobData({
        params: { inputPath: '/tmp/video.mp4' },
      });
      const job = createMockJob(JOB_TYPES.EXTRACT_FRAMES, data, 'job-123', {
        attemptsMade: 2,
      });
      ffmpegService.extractFrame.mockRejectedValue(
        new Error('Frame extraction failed'),
      );

      await expect(processor.handleExtractFrames(job)).rejects.toThrow(
        'Frame extraction failed',
      );
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failed',
        }),
      );
    });
  });

  // ==========================================================================
  // handleGetVideoMetadata
  // ==========================================================================
  describe('handleGetVideoMetadata', () => {
    it('should get video metadata successfully', async () => {
      const data = createMockJobData({
        params: { videoPath: '/tmp/video.mp4' },
      });
      const job = createMockJob(JOB_TYPES.GET_VIDEO_METADATA, data);

      const result = await processor.handleGetVideoMetadata(job);

      expect(result.success).toBe(true);
      expect(result.metadata).toMatchObject({
        codec: 'h264',
        duration: 10,
        fps: 30,
        height: 1080,
        width: 1920,
      });
      expect(ffmpegService.getVideoMetadata).toHaveBeenCalledWith(
        '/tmp/video.mp4',
      );
    });

    it('should handle metadata extraction errors', async () => {
      const data = createMockJobData({
        params: { videoPath: '/tmp/video.mp4' },
      });
      const job = createMockJob(JOB_TYPES.GET_VIDEO_METADATA, data, 'job-123', {
        attemptsMade: 2,
      });
      ffmpegService.getVideoMetadata.mockRejectedValue(
        new Error('Metadata failed'),
      );

      await expect(processor.handleGetVideoMetadata(job)).rejects.toThrow(
        'Metadata failed',
      );
      expect(completionPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failed',
        }),
      );
    });
  });

  // ==========================================================================
  // Edge Cases
  // ==========================================================================
  describe('Edge Cases', () => {
    it('should handle download from URL when s3Key is not provided', async () => {
      const data = createMockJobData({
        params: {
          inputPath: 'https://example.com/video.mp4',
          s3Key: undefined,
        },
      });
      const job = createMockJob(JOB_TYPES.REVERSE_VIDEO, data);

      await processor.handleReverse(job);

      expect(s3Service.downloadFromUrl).toHaveBeenCalled();
      expect(s3Service.downloadFile).not.toHaveBeenCalled();
    });

    it('should handle progress callback with default percent', async () => {
      ffmpegService.resizeVideo.mockImplementation(
        (_input, _output, _w, _h, onProgress) => {
          // Progress without percent
          onProgress?.({ frames: 100, time: '00:00:05' });
          return Promise.resolve();
        },
      );

      const job = createMockJob(JOB_TYPES.RESIZE_VIDEO, createMockJobData());

      await processor.handleResize(job);

      expect(webSocketService.emitProgress).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ percent: 50 }),
        expect.any(String),
        expect.any(String),
      );
    });

    it('fails a finished job whose completion event was not stored, so it runs again', async () => {
      completionPublisher.publish.mockRejectedValueOnce(
        new Error('Redis error'),
      );

      const job = createMockJob(JOB_TYPES.RESIZE_VIDEO, createMockJobData());

      await expect(processor.handleResize(job)).rejects.toThrow('Redis error');
    });

    it('keeps the original error when a failure event cannot be stored', async () => {
      ffmpegService.resizeVideo.mockRejectedValueOnce(new Error('ffmpeg died'));
      completionPublisher.publish.mockRejectedValueOnce(
        new Error('Redis error'),
      );

      const job = createMockJob(
        JOB_TYPES.RESIZE_VIDEO,
        createMockJobData(),
        'job-123',
        { attemptsMade: 2 },
      );

      await expect(processor.handleResize(job)).rejects.toThrow('ffmpeg died');
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to queue video completion event'),
      );
    });
  });

  // ==========================================================================
  // Terminal failure is published on the final attempt only
  // ==========================================================================
  describe('terminal failure publishing', () => {
    const cases: Array<{
      arrange: () => void;
      jobType: JobType;
      name: string;
      run: (job: Job<VideoJobData>) => Promise<unknown>;
      data: VideoJobData;
    }> = [
      {
        arrange: () =>
          ffmpegService.getVideoMetadata.mockRejectedValue(
            new Error('ffprobe failed'),
          ),
        data: createMockJobData({ params: { inputPath: '/tmp/input.mp4' } }),
        jobType: JOB_TYPES.EXTRACT_FRAMES as JobType,
        name: 'handleExtractFrames',
        run: (job) => processor.handleExtractFrames(job),
      },
      {
        arrange: () =>
          ffmpegService.getVideoMetadata.mockRejectedValue(
            new Error('ffprobe failed'),
          ),
        data: createMockJobData({ params: { videoPath: '/tmp/input.mp4' } }),
        jobType: JOB_TYPES.GET_VIDEO_METADATA as JobType,
        name: 'handleGetVideoMetadata',
        run: (job) => processor.handleGetVideoMetadata(job),
      },
      {
        arrange: () =>
          hookRemixService.processHookRemix.mockRejectedValue(
            new Error('ffprobe failed'),
          ),
        data: createMockJobData(),
        jobType: JOB_TYPES.HOOK_REMIX as JobType,
        name: 'handleHookRemix',
        run: (job) => processor.handleHookRemix(job),
      },
    ];

    describe.each(cases)('$name', ({ arrange, data, jobType, run }) => {
      it('rethrows without publishing a failed completion on a non-final attempt', async () => {
        arrange();
        const job = createMockJob(jobType, data);

        await expect(run(job)).rejects.toThrow('ffprobe failed');

        expect(completionPublisher.publish).not.toHaveBeenCalled();
      });

      it('publishes the failed completion once on the final attempt and rethrows', async () => {
        arrange();
        const job = createMockJob(jobType, data, 'job-123', {
          attemptsMade: 2,
        });

        await expect(run(job)).rejects.toThrow('ffprobe failed');

        expect(completionPublisher.publish).toHaveBeenCalledTimes(1);
        expect(completionPublisher.publish).toHaveBeenCalledWith(
          expect.objectContaining({
            error: 'ffprobe failed',
            ingredientId: data.ingredientId,
            status: 'failed',
          }),
        );
      });
    });
  });
});
