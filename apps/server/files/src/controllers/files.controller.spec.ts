import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';
import { Readable } from 'node:stream';
import { ConfigService } from '@files/config/config.service';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { FilesController } from '@files/controllers/files.controller';
import { FilesMetadataController } from '@files/controllers/files-metadata.controller';
import { FilesProcessingController } from '@files/controllers/files-processing.controller';
import { FilesStorageController } from '@files/controllers/files-storage.controller';
import { FilesTrendPlaybackController } from '@files/controllers/files-trend-playback.controller';
import { TempFileCleanupCron } from '@files/cron/temp-file-cleanup.cron';
import { EditorRenderQueueService } from '@files/queues/editor-render-queue.service';
import { FileQueueService } from '@files/queues/file-queue.service';
import { ImageQueueService } from '@files/queues/image-queue.service';
import { VideoQueueService } from '@files/queues/video-queue.service';
import { YoutubeQueueService } from '@files/queues/youtube-queue.service';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { FilesService } from '@files/services/files/files.service';
import { HookRemixService } from '@files/services/hook-remix/hook-remix.service';
import { ImagesSplitService } from '@files/services/images/images-split.service';
import { S3Service } from '@files/services/s3/s3.service';
import { VideoThumbnailService } from '@files/services/thumbnails/video-thumbnail.service';
import { TrendPlaybackService } from '@files/services/trend-playback/trend-playback.service';
import { UploadService } from '@files/services/upload/upload.service';
import type { FFprobeData } from '@files/shared/interfaces/ffmpeg.interfaces';
import { IngredientFormat } from '@genfeedai/contracts';
import { EDITOR_RENDERER_VERSION } from '@genfeedai/contracts/interfaces';
import { FILE_JOB_TYPES as JOB_TYPES } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpException, StreamableFile } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Response } from 'express';

const { guardedFetch } = vi.hoisted(() => ({ guardedFetch: vi.fn() }));
vi.mock('@libs/security/destination-guard', () => ({
  safeFetch: guardedFetch,
}));

// Mock fs module
const fsMock = vi.hoisted(() => ({
  existsSync: vi.fn().mockReturnValue(true),
  mkdirSync: vi.fn(),
  promises: {
    open: vi.fn(async () => ({
      close: async () => undefined,
      writeFile: async () => undefined,
    })),
  },
  readFileSync: vi.fn().mockReturnValue(Buffer.from('test-content')),
  renameSync: vi.fn(),
  unlinkSync: vi.fn(),
  writeFileSync: vi.fn(),
}));
vi.mock('fs', () => fsMock);
vi.mock('node:fs', () => fsMock);

// Mock path.resolve to return predictable paths
const pathMockFactory = vi.hoisted(() => async () => ({
  ...(await vi.importActual('path')),
  basename: vi.fn((filepath: string) => filepath.split('/').pop()),
  extname: vi.fn((filename: string) => {
    const ext = filename.split('.').pop();
    return ext ? `.${ext}` : '';
  }),
  resolve: vi.fn((...args: string[]) => args.join('/')),
}));
vi.mock('path', pathMockFactory);
vi.mock('node:path', pathMockFactory);

/** What ffprobe reports for a two-minute 1080p H.264 clip. */
const probedVideo: FFprobeData = {
  format: {
    bit_rate: '5000000',
    duration: '120',
    filename: '/path/to/video.mp4',
    size: '75000000',
  },
  streams: [
    {
      avg_frame_rate: '30/1',
      codec_long_name: 'H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10',
      codec_name: 'h264',
      codec_type: 'video',
      height: 1080,
      index: 0,
      width: 1920,
    },
  ],
};

describe('FilesController', () => {
  type PublicController<T> = Pick<T, keyof T>;
  type TestFilesController = PublicController<FilesController> &
    PublicController<FilesMetadataController> &
    PublicController<FilesProcessingController> &
    PublicController<FilesStorageController> &
    PublicController<FilesTrendPlaybackController>;

  let controller: TestFilesController;
  let videoQueueService: VideoQueueService;
  let imageQueueService: ImageQueueService;
  let fileQueueService: FileQueueService;
  let youtubeQueueService: YoutubeQueueService;
  let s3Service: S3Service;
  let uploadService: UploadService;
  let videoThumbnailService: VideoThumbnailService;
  let imagesSplitService: ImagesSplitService;
  let filesService: FilesService;
  let tempFileCleanupCron: TempFileCleanupCron;
  let ffmpegService: FFmpegService;

  const mockJob = {
    data: {},
    failedReason: null,
    getState: vi.fn().mockResolvedValue('waiting'),
    id: 'job_123',
    progress: 50,
    returnvalue: { success: true },
  };

  const mockEditorRenderQueueService = {
    addEditorCompositionJob: vi.fn().mockResolvedValue(mockJob),
    getJob: vi.fn(),
    getJobCounts: vi.fn().mockResolvedValue({
      active: 1,
      completed: 4,
      failed: 0,
      waiting: 2,
    }),
  };

  const mockVideoQueueService = {
    addCaptionsJob: vi.fn().mockResolvedValue(mockJob),
    addExtractFramesJob: vi.fn().mockResolvedValue(mockJob),
    addExtractReferenceFramesJob: vi.fn().mockResolvedValue(mockJob),
    addGetVideoMetadataJob: vi.fn().mockResolvedValue(mockJob),
    addGifConversionJob: vi.fn().mockResolvedValue(mockJob),
    addMergeJob: vi.fn().mockResolvedValue(mockJob),
    addMirrorJob: vi.fn().mockResolvedValue(mockJob),
    addPortraitConversionJob: vi.fn().mockResolvedValue(mockJob),
    addResizeJob: vi.fn().mockResolvedValue(mockJob),
    addReverseJob: vi.fn().mockResolvedValue(mockJob),
    addTextOverlayJob: vi.fn().mockResolvedValue(mockJob),
    addClipTrimJob: vi.fn().mockResolvedValue(mockJob),
    addTrimJob: vi.fn().mockResolvedValue(mockJob),
    addVideoToAudioJob: vi.fn().mockResolvedValue(mockJob),
    getJob: vi.fn(),
    getJobCounts: vi.fn().mockResolvedValue({
      active: 2,
      completed: 100,
      failed: 1,
      waiting: 5,
    }),
  };

  const mockImageQueueService = {
    addImageToVideoJob: vi.fn().mockResolvedValue(mockJob),
    addKenBurnsJob: vi.fn().mockResolvedValue(mockJob),
    addPortraitBlurJob: vi.fn().mockResolvedValue(mockJob),
    addResizeImageJob: vi.fn().mockResolvedValue(mockJob),
    addSplitScreenJob: vi.fn().mockResolvedValue(mockJob),
    getJob: vi.fn(),
    getJobCounts: vi.fn().mockResolvedValue({
      active: 1,
      completed: 50,
      failed: 0,
      waiting: 3,
    }),
  };

  const mockFileQueueService = {
    addCaptionsOverlayJob: vi.fn().mockResolvedValue(mockJob),
    addCleanupJob: vi.fn().mockResolvedValue(mockJob),
    addClipsJob: vi.fn().mockResolvedValue(mockJob),
    addDownloadJob: vi.fn().mockResolvedValue(mockJob),
    addPrepareFilesJob: vi.fn().mockResolvedValue(mockJob),
    addUploadToS3Job: vi.fn().mockResolvedValue(mockJob),
    addWatermarkJob: vi.fn().mockResolvedValue(mockJob),
    getJob: vi.fn(),
    getJobCounts: vi.fn().mockResolvedValue({
      active: 0,
      completed: 75,
      failed: 2,
      waiting: 2,
    }),
  };

  const mockYoutubeQueueService = {
    addUploadJob: vi.fn().mockResolvedValue(mockJob),
    getJob: vi.fn(),
  };

  const mockConfigService = {
    get: vi.fn((key: string): string | null => {
      if (key === 'WEBSOCKET_URL') {
        return 'ws://localhost:3000';
      }
      return null;
    }),
  };

  const mockFFmpegService = {
    getVideoMetadata: vi.fn().mockResolvedValue(probedVideo),
  };

  const mockS3Service = {
    copyFile: vi.fn().mockResolvedValue(undefined),
    generateS3Key: vi.fn((type, key) => `ingredients/${type}/${key}`),
    getFileStream: vi.fn().mockResolvedValue(Readable.from(['test'])),
    getPresignedDownloadUrl: vi
      .fn()
      .mockResolvedValue('https://s3.presigned.download.url'),
    getPresignedUploadUrl: vi.fn().mockResolvedValue({
      publicUrl: 'https://s3.public.url',
      uploadUrl: 'https://s3.presigned.upload.url',
    }),
    getPublicUrl: vi.fn((key) => `https://s3.amazonaws.com/bucket/${key}`),
  };

  const mockUploadService = {
    deleteStoredObject: vi.fn().mockResolvedValue(undefined),
    storedObjectExists: vi.fn().mockResolvedValue(true),
    uploadToS3: vi.fn().mockResolvedValue({
      key: 'ingredients/video/uploaded-file.mp4',
      publicUrl: 'https://s3.amazonaws.com/uploaded-file.mp4',
    }),
  };

  const mockVideoThumbnailService = {
    generateThumbnail: vi
      .fn()
      .mockResolvedValue('https://s3.amazonaws.com/thumbnail.jpg'),
  };

  const mockImagesSplitService = {
    splitImage: vi.fn().mockResolvedValue([
      { buffer: Buffer.from('frame1'), height: 512, width: 512 },
      { buffer: Buffer.from('frame2'), height: 512, width: 512 },
      { buffer: Buffer.from('frame3'), height: 512, width: 512 },
      { buffer: Buffer.from('frame4'), height: 512, width: 512 },
    ]),
  };

  const mockFilesService = {
    resizeImage: vi.fn().mockResolvedValue(Buffer.from('resized-image-data')),
  };

  const mockTempFileCleanupCron = {
    cleanupTempFiles: vi.fn(),
    manualCleanup: vi.fn().mockResolvedValue({
      filesDeleted: 5,
      message: 'Cleanup completed',
      totalFiles: 10,
    }),
  };

  const mockTrendPlaybackService = {
    prepare: vi.fn(),
    remove: vi.fn(),
  };

  const mockHookRemixService = {
    processHookRemix: vi.fn(),
  };

  const mockLoggerService = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    guardedFetch.mockReset();
    mockConfigService.get.mockImplementation((key: string) =>
      key === 'GENFEEDAI_API_KEY'
        ? 'internal-key'
        : key === 'WEBSOCKET_URL'
          ? 'ws://localhost:3000'
          : null,
    );

    const fs = nodeFs as unknown as Record<string, ReturnType<typeof vi.fn>>;
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue(Buffer.from('test-content'));
    fs.writeFileSync.mockImplementation(() => undefined);
    fs.mkdirSync.mockImplementation(() => undefined);
    fs.unlinkSync.mockImplementation(() => undefined);

    const path = nodePath as unknown as Record<
      string,
      ReturnType<typeof vi.fn>
    >;
    path.resolve.mockImplementation((...args: string[]) => args.join('/'));
    path.basename.mockImplementation((filepath: string) =>
      filepath.split('/').pop(),
    );
    path.extname.mockImplementation((filename: string) => {
      const ext = filename.split('.').pop();
      return ext ? `.${ext}` : '';
    });

    mockVideoQueueService.addCaptionsJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addExtractFramesJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addGetVideoMetadataJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addGifConversionJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addMergeJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addMirrorJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addPortraitConversionJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addResizeJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addReverseJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addTextOverlayJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addClipTrimJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addTrimJob.mockResolvedValue(mockJob);
    mockVideoQueueService.addVideoToAudioJob.mockResolvedValue(mockJob);
    mockVideoQueueService.getJobCounts.mockResolvedValue({
      active: 2,
      completed: 100,
      failed: 1,
      waiting: 5,
    });

    mockJob.getState.mockResolvedValue('waiting');

    mockVideoQueueService.getJob.mockResolvedValue(null);

    mockImageQueueService.addImageToVideoJob.mockResolvedValue(mockJob);
    mockImageQueueService.addKenBurnsJob.mockResolvedValue(mockJob);
    mockImageQueueService.addPortraitBlurJob.mockResolvedValue(mockJob);
    mockImageQueueService.addResizeImageJob.mockResolvedValue(mockJob);
    mockImageQueueService.addSplitScreenJob.mockResolvedValue(mockJob);
    mockImageQueueService.getJob.mockResolvedValue(null);
    mockImageQueueService.getJobCounts.mockResolvedValue({
      active: 1,
      completed: 50,
      failed: 0,
      waiting: 3,
    });

    mockFileQueueService.addCaptionsOverlayJob.mockResolvedValue(mockJob);
    mockFileQueueService.addCleanupJob.mockResolvedValue(mockJob);
    mockFileQueueService.addClipsJob.mockResolvedValue(mockJob);
    mockFileQueueService.addDownloadJob.mockResolvedValue(mockJob);
    mockFileQueueService.addPrepareFilesJob.mockResolvedValue(mockJob);
    mockFileQueueService.addUploadToS3Job.mockResolvedValue(mockJob);
    mockFileQueueService.addWatermarkJob.mockResolvedValue(mockJob);
    mockFileQueueService.getJob.mockResolvedValue(null);
    mockFileQueueService.getJobCounts.mockResolvedValue({
      active: 0,
      completed: 75,
      failed: 2,
      waiting: 2,
    });

    mockYoutubeQueueService.addUploadJob.mockResolvedValue(mockJob);
    mockYoutubeQueueService.getJob.mockResolvedValue(null);

    mockS3Service.copyFile.mockResolvedValue(undefined);
    mockS3Service.generateS3Key.mockImplementation(
      (type: string, key: string) => `ingredients/${type}/${key}`,
    );
    mockS3Service.getFileStream.mockResolvedValue(Readable.from(['test']));
    mockS3Service.getPresignedDownloadUrl.mockResolvedValue(
      'https://s3.presigned.download.url',
    );
    mockS3Service.getPresignedUploadUrl.mockResolvedValue({
      publicUrl: 'https://s3.public.url',
      uploadUrl: 'https://s3.presigned.upload.url',
    });
    mockS3Service.getPublicUrl.mockImplementation(
      (key: string) => `https://s3.amazonaws.com/bucket/${key}`,
    );

    mockUploadService.uploadToS3.mockResolvedValue({
      key: 'ingredients/video/uploaded-file.mp4',
      publicUrl: 'https://s3.amazonaws.com/uploaded-file.mp4',
    });

    mockVideoThumbnailService.generateThumbnail.mockResolvedValue(
      'https://s3.amazonaws.com/thumbnail.jpg',
    );

    mockImagesSplitService.splitImage.mockResolvedValue([
      { buffer: Buffer.from('frame1'), height: 512, width: 512 },
      { buffer: Buffer.from('frame2'), height: 512, width: 512 },
      { buffer: Buffer.from('frame3'), height: 512, width: 512 },
      { buffer: Buffer.from('frame4'), height: 512, width: 512 },
    ]);
    mockFilesService.resizeImage.mockResolvedValue(
      Buffer.from('resized-image-data'),
    );

    mockTempFileCleanupCron.manualCleanup.mockResolvedValue({
      filesDeleted: 5,
      message: 'Cleanup completed',
      totalFiles: 10,
    });

    mockFFmpegService.getVideoMetadata.mockResolvedValue(probedVideo);

    const module: TestingModule = await Test.createTestingModule({
      controllers: [
        FilesController,
        FilesMetadataController,
        FilesProcessingController,
        FilesStorageController,
        FilesTrendPlaybackController,
      ],
      providers: [
        { provide: ConfigService, useValue: mockConfigService },
        {
          provide: EditorRenderQueueService,
          useValue: mockEditorRenderQueueService,
        },
        { provide: FileQueueService, useValue: mockFileQueueService },
        { provide: FFmpegService, useValue: mockFFmpegService },
        { provide: FilesService, useValue: mockFilesService },
        { provide: HookRemixService, useValue: mockHookRemixService },
        { provide: ImageQueueService, useValue: mockImageQueueService },
        { provide: ImagesSplitService, useValue: mockImagesSplitService },
        { provide: LoggerService, useValue: mockLoggerService },
        { provide: S3Service, useValue: mockS3Service },
        { provide: TempFileCleanupCron, useValue: mockTempFileCleanupCron },
        { provide: TrendPlaybackService, useValue: mockTrendPlaybackService },
        { provide: UploadService, useValue: mockUploadService },
        { provide: VideoQueueService, useValue: mockVideoQueueService },
        { provide: VideoThumbnailService, useValue: mockVideoThumbnailService },
        { provide: YoutubeQueueService, useValue: mockYoutubeQueueService },
      ],
    }).compile();

    const jobsController = module.get<FilesController>(FilesController);
    const metadataController = module.get<FilesMetadataController>(
      FilesMetadataController,
    );
    const processingController = module.get<FilesProcessingController>(
      FilesProcessingController,
    );
    const trendPlaybackController = module.get<FilesTrendPlaybackController>(
      FilesTrendPlaybackController,
    );
    const storageController = module.get<FilesStorageController>(
      FilesStorageController,
    );

    controller = {
      cleanupTempFiles:
        metadataController.cleanupTempFiles.bind(metadataController),
      copyFile: storageController.copyFile.bind(storageController),
      deleteStoredObject:
        storageController.deleteStoredObject.bind(storageController),
      downloadFile: storageController.downloadFile.bind(storageController),
      generateThumbnail:
        processingController.generateThumbnail.bind(processingController),
      getFileMetadata:
        metadataController.getFileMetadata.bind(metadataController),
      getJobStatus: jobsController.getJobStatus.bind(jobsController),
      getPresignedDownloadUrl:
        storageController.getPresignedDownloadUrl.bind(storageController),
      getPresignedDownloadUrlForObjectKey:
        storageController.getPresignedDownloadUrlForObjectKey.bind(
          storageController,
        ),
      getPresignedUploadUrl:
        storageController.getPresignedUploadUrl.bind(storageController),
      getQueueStats: jobsController.getQueueStats.bind(jobsController),
      getTempFile: metadataController.getTempFile.bind(metadataController),
      inspectVideoQa:
        processingController.inspectVideoQa.bind(processingController),
      processFile: jobsController.processFile.bind(jobsController),
      processHookRemix: jobsController.processHookRemix.bind(jobsController),
      processImage: jobsController.processImage.bind(jobsController),
      prepareTrendPlayback: trendPlaybackController.prepareTrendPlayback.bind(
        trendPlaybackController,
      ),
      processVideo: jobsController.processVideo.bind(jobsController),
      processYoutube: jobsController.processYoutube.bind(jobsController),
      removeTrendPlayback: trendPlaybackController.removeTrendPlayback.bind(
        trendPlaybackController,
      ),
      resizeImage: processingController.resizeImage.bind(processingController),
      splitImage: processingController.splitImage.bind(processingController),
      storedObjectExists:
        storageController.storedObjectExists.bind(storageController),
      uploadFile: storageController.uploadFile.bind(storageController),
      uploadMultipart:
        storageController.uploadMultipart.bind(storageController),
    };
    videoQueueService = module.get<VideoQueueService>(VideoQueueService);
    imageQueueService = module.get<ImageQueueService>(ImageQueueService);
    fileQueueService = module.get<FileQueueService>(FileQueueService);
    youtubeQueueService = module.get<YoutubeQueueService>(YoutubeQueueService);
    s3Service = module.get<S3Service>(S3Service);
    uploadService = module.get<UploadService>(UploadService);
    videoThumbnailService = module.get<VideoThumbnailService>(
      VideoThumbnailService,
    );
    imagesSplitService = module.get<ImagesSplitService>(ImagesSplitService);
    filesService = module.get<FilesService>(FilesService);
    tempFileCleanupCron = module.get<TempFileCleanupCron>(TempFileCleanupCron);
    ffmpegService = module.get<FFmpegService>(FFmpegService);
  });

  afterEach(() => {
    vi.clearAllMocks();
    guardedFetch.mockReset();
    mockConfigService.get.mockImplementation((key: string) =>
      key === 'GENFEEDAI_API_KEY'
        ? 'internal-key'
        : key === 'WEBSOCKET_URL'
          ? 'ws://localhost:3000'
          : null,
    );
  });

  // ==========================================================================
  // Initialization
  // ==========================================================================
  describe('initialization', () => {
    it('should be defined', () => {
      expect(controller).toBeDefined();
    });

    it('should have all required dependencies injected', () => {
      expect(videoQueueService).toBeDefined();
      expect(imageQueueService).toBeDefined();
      expect(fileQueueService).toBeDefined();
      expect(youtubeQueueService).toBeDefined();
      expect(s3Service).toBeDefined();
      expect(uploadService).toBeDefined();
      expect(videoThumbnailService).toBeDefined();
      expect(imagesSplitService).toBeDefined();
      expect(filesService).toBeDefined();
      expect(tempFileCleanupCron).toBeDefined();
      expect(ffmpegService).toBeDefined();
    });
  });

  // ==========================================================================
  // processVideo
  // ==========================================================================
  describe('processVideo', () => {
    const baseBody = {
      ingredientId: 'ingredient_123',
      organizationId: 'org_123',
      params: { height: 1080, width: 1920 },
      room: 'room_123',
      userId: 'user_123',
    };

    it('should process RESIZE_VIDEO job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.RESIZE_VIDEO };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addResizeJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
      expect(result.type).toBe(JOB_TYPES.RESIZE_VIDEO);
    });

    it('should process MERGE_VIDEOS job', async () => {
      const body = {
        ...baseBody,
        params: { sourceIds: ['id1', 'id2'] },
        type: JOB_TYPES.MERGE_VIDEOS,
      };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addMergeJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process ADD_CAPTIONS job', async () => {
      const body = {
        ...baseBody,
        params: { captionContent: 'Test' },
        type: JOB_TYPES.ADD_CAPTIONS,
      };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addCaptionsJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process VIDEO_TO_GIF job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.VIDEO_TO_GIF };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addGifConversionJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process REVERSE_VIDEO job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.REVERSE_VIDEO };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addReverseJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process MIRROR_VIDEO job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.MIRROR_VIDEO };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addMirrorJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process ADD_TEXT_OVERLAY job', async () => {
      const body = {
        ...baseBody,
        params: { text: 'Hello' },
        type: JOB_TYPES.ADD_TEXT_OVERLAY,
      };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addTextOverlayJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process CONVERT_TO_PORTRAIT job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.CONVERT_TO_PORTRAIT };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addPortraitConversionJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process VIDEO_TO_AUDIO job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.VIDEO_TO_AUDIO };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addVideoToAudioJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process TRIM_VIDEO job', async () => {
      const body = {
        ...baseBody,
        params: { endTime: 10, startTime: 0 },
        type: JOB_TYPES.TRIM_VIDEO,
      };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addTrimJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process CLIP_TRIM job', async () => {
      const body = {
        ...baseBody,
        params: { endTime: 40, startTime: 10 },
        type: JOB_TYPES.CLIP_TRIM,
      };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addClipTrimJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process EXTRACT_FRAMES job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.EXTRACT_FRAMES };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addExtractFramesJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process EXTRACT_REFERENCE_FRAMES job', async () => {
      const body = {
        ...baseBody,
        params: {
          inputPath: 'https://www.youtube.com/watch?v=test',
          timestamps: [5, 15],
        },
        type: JOB_TYPES.EXTRACT_REFERENCE_FRAMES,
      };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addExtractReferenceFramesJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process GET_VIDEO_METADATA job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.GET_VIDEO_METADATA };
      const result = await controller.processVideo(body);

      expect(videoQueueService.addGetVideoMetadataJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process an editor Remotion composition job', async () => {
      const body = {
        ...baseBody,
        params: {
          assetManifest: [],
          rendererVersion: EDITOR_RENDERER_VERSION,
          snapshot: {
            projectId: 'project-123',
            settings: {
              backgroundColor: '#000000',
              format: IngredientFormat.LANDSCAPE,
              fps: 30,
              height: 1080,
              width: 1920,
            },
            totalDurationFrames: 300,
            tracks: [],
            version: 1 as const,
          },
        },
        type: JOB_TYPES.RENDER_EDITOR_COMPOSITION,
      };

      const result = await controller.processVideo(body);

      expect(
        mockEditorRenderQueueService.addEditorCompositionJob,
      ).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should throw error for unknown video type', async () => {
      const body = { ...baseBody, type: 'unknown-type' };

      await expect(controller.processVideo(body as never)).rejects.toThrow(
        HttpException,
      );
      await expect(controller.processVideo(body as never)).rejects.toThrow(
        'Unknown video processing type',
      );
    });

    it('should use default priority when not provided', async () => {
      const body = { ...baseBody, type: JOB_TYPES.RESIZE_VIDEO };
      await controller.processVideo(body);

      expect(videoQueueService.addResizeJob).toHaveBeenCalledWith(
        expect.objectContaining({
          priority: expect.any(Number),
        }),
      );
    });

    it('should generate unique id when not provided', async () => {
      const body = { ...baseBody, type: JOB_TYPES.RESIZE_VIDEO };
      await controller.processVideo(body);

      expect(videoQueueService.addResizeJob).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.stringContaining('video-'),
        }),
      );
    });

    it('should handle queue service errors', async () => {
      mockVideoQueueService.addResizeJob.mockRejectedValueOnce(
        new Error('Queue unavailable'),
      );

      const body = { ...baseBody, type: JOB_TYPES.RESIZE_VIDEO };

      await expect(controller.processVideo(body)).rejects.toThrow(
        HttpException,
      );
    });
  });

  // ==========================================================================
  // processImage
  // ==========================================================================
  describe('processImage', () => {
    const baseBody = {
      ingredientId: 'ingredient_123',
      organizationId: 'org_123',
      params: {},
      userId: 'user_123',
    };

    it('should process image-to-video job', async () => {
      const body = {
        ...baseBody,
        params: { duration: 5 },
        type: JOB_TYPES.IMAGE_TO_VIDEO,
      };
      const result = await controller.processImage(body);

      expect(imageQueueService.addImageToVideoJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
      expect(result.type).toBe('image-to-video');
    });

    it('should process ken-burns-effect job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.KEN_BURNS_EFFECT };
      const result = await controller.processImage(body);

      expect(imageQueueService.addKenBurnsJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process split-screen job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.SPLIT_SCREEN };
      const result = await controller.processImage(body);

      expect(imageQueueService.addSplitScreenJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process portrait-blur job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.PORTRAIT_BLUR };
      const result = await controller.processImage(body);

      expect(imageQueueService.addPortraitBlurJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process resize-image job', async () => {
      const body = {
        ...baseBody,
        params: { height: 600, width: 800 },
        type: JOB_TYPES.RESIZE_IMAGE,
      };
      const result = await controller.processImage(body);

      expect(imageQueueService.addResizeImageJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should throw error for unknown image type', async () => {
      const body = { ...baseBody, type: 'unknown-image-type' };

      await expect(controller.processImage(body as never)).rejects.toThrow(
        HttpException,
      );
      await expect(controller.processImage(body as never)).rejects.toThrow(
        'Unknown image processing type',
      );
    });

    it('should handle queue service errors', async () => {
      mockImageQueueService.addImageToVideoJob.mockRejectedValueOnce(
        new Error('Queue error'),
      );

      const body = { ...baseBody, type: JOB_TYPES.IMAGE_TO_VIDEO };

      await expect(controller.processImage(body)).rejects.toThrow(
        HttpException,
      );
    });
  });

  // ==========================================================================
  // processFile
  // ==========================================================================
  describe('processFile', () => {
    const baseBody = {
      ingredientId: 'ingredient_123',
      organizationId: 'org_123',
      params: {},
      userId: 'user_123',
    };

    it('should process download-file job', async () => {
      const body = {
        ...baseBody,
        type: JOB_TYPES.DOWNLOAD_FILE,
        url: 'https://example.com/file.mp4',
      };
      const result = await controller.processFile(body);

      expect(fileQueueService.addDownloadJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
      expect(result.type).toBe('download-file');
    });

    it('should process prepare-all-files job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.PREPARE_ALL_FILES };
      const result = await controller.processFile(body);

      expect(fileQueueService.addPrepareFilesJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process cleanup-temp-files job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.CLEANUP_TEMP_FILES };
      const result = await controller.processFile(body);

      expect(fileQueueService.addCleanupJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process upload-to-s3 job', async () => {
      const body = {
        ...baseBody,
        filePath: '/path/to/file.mp4',
        type: JOB_TYPES.UPLOAD_TO_S3,
      };
      const result = await controller.processFile(body);

      expect(fileQueueService.addUploadToS3Job).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process add-watermark job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.ADD_WATERMARK };
      const result = await controller.processFile(body);

      expect(fileQueueService.addWatermarkJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process create-clips job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.CREATE_CLIPS };
      const result = await controller.processFile(body);

      expect(fileQueueService.addClipsJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should process add-captions-overlay job', async () => {
      const body = { ...baseBody, type: JOB_TYPES.ADD_CAPTIONS_OVERLAY };
      const result = await controller.processFile(body);

      expect(fileQueueService.addCaptionsOverlayJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
    });

    it('should throw error for unknown file type', async () => {
      const body = { ...baseBody, type: 'unknown-file-type' };

      await expect(controller.processFile(body as never)).rejects.toThrow(
        HttpException,
      );
      await expect(controller.processFile(body as never)).rejects.toThrow(
        'Unknown file processing type',
      );
    });

    it('should include delay in job data when provided', async () => {
      const body = {
        ...baseBody,
        delay: 5000,
        type: JOB_TYPES.DOWNLOAD_FILE,
      };
      await controller.processFile(body);

      expect(fileQueueService.addDownloadJob).toHaveBeenCalledWith(
        expect.objectContaining({ delay: 5000 }),
      );
    });
  });

  // ==========================================================================
  // processYoutube
  // ==========================================================================
  describe('trend playback', () => {
    it('returns the saved copy for a TikTok clip', async () => {
      mockTrendPlaybackService.prepare.mockResolvedValue({
        playbackKey: 'assets/trend-playback/v1-1.mp4',
        playbackUrl: 'https://cdn.test/assets/trend-playback/v1-1.mp4',
        size: 10,
      });

      await expect(
        controller.prepareTrendPlayback({
          sourceUrl: 'https://www.tiktok.com/@a/video/1',
          videoId: 'v1',
        }),
      ).resolves.toMatchObject({
        playbackUrl: 'https://cdn.test/assets/trend-playback/v1-1.mp4',
      });
    });

    it('refuses a request without a source url or video id', async () => {
      await expect(
        controller.prepareTrendPlayback({ sourceUrl: '', videoId: 'v1' }),
      ).rejects.toBeInstanceOf(HttpException);
      await expect(
        controller.removeTrendPlayback({ playbackKey: '' }),
      ).rejects.toBeInstanceOf(HttpException);
    });

    it('answers a failed download with a server error', async () => {
      mockTrendPlaybackService.prepare.mockRejectedValue(new Error('blocked'));

      await expect(
        controller.prepareTrendPlayback({
          sourceUrl: 'https://www.tiktok.com/@a/video/1',
          videoId: 'v1',
        }),
      ).rejects.toMatchObject({ status: 500 });
    });

    it('removes a saved copy', async () => {
      mockTrendPlaybackService.remove.mockResolvedValue(undefined);

      await expect(
        controller.removeTrendPlayback({
          playbackKey: 'assets/trend-playback/v1-1.mp4',
        }),
      ).resolves.toEqual({ removed: true });
    });
  });

  describe('processYoutube', () => {
    const baseBody = {
      brandId: 'brand_123',
      credential: {
        accessToken: 'access_token',
        clientId: 'client_id',
        clientSecret: 'client_secret',
        redirectUri: 'https://redirect.uri',
        refreshToken: 'refresh_token',
      },
      description: 'Test Description',
      ingredientId: 'ingredient_123',
      organizationId: 'org_123',
      postId: 'post_123',
      tags: ['tag1', 'tag2'],
      title: 'Test Video',
      userId: 'user_123',
    };

    it('should process youtube upload job', async () => {
      const result = await controller.processYoutube(baseBody);

      expect(youtubeQueueService.addUploadJob).toHaveBeenCalled();
      expect(result.jobId).toBe('job_123');
      expect(result.type).toBe('upload-youtube');
      expect(result.postId).toBe('post_123');
    });

    it('should default to unlisted status', async () => {
      await controller.processYoutube(baseBody);

      expect(youtubeQueueService.addUploadJob).toHaveBeenCalledWith(
        expect.objectContaining({
          isUnlisted: true,
          status: 'unlisted',
        }),
      );
    });

    it('should handle public status', async () => {
      await controller.processYoutube({ ...baseBody, status: 'public' });

      expect(youtubeQueueService.addUploadJob).toHaveBeenCalledWith(
        expect.objectContaining({
          isUnlisted: false,
          status: 'public',
        }),
      );
    });

    it('should handle scheduled status with date', async () => {
      const scheduledDate = '2025-01-15T10:00:00Z';
      await controller.processYoutube({
        ...baseBody,
        scheduledDate,
        status: 'scheduled',
      });

      expect(youtubeQueueService.addUploadJob).toHaveBeenCalledWith(
        expect.objectContaining({
          scheduledDate,
          status: 'scheduled',
        }),
      );
    });

    it('should handle queue service errors', async () => {
      mockYoutubeQueueService.addUploadJob.mockRejectedValueOnce(
        new Error('YouTube API error'),
      );

      await expect(controller.processYoutube(baseBody)).rejects.toThrow(
        HttpException,
      );
    });
  });

  // ==========================================================================
  // getJobStatus
  // ==========================================================================
  describe('getJobStatus', () => {
    it('should return job status from video queue', async () => {
      mockVideoQueueService.getJob.mockResolvedValueOnce(mockJob);

      const result = await controller.getJobStatus('job_123');

      expect(result.jobId).toBe('job_123');
      expect(result.state).toBe('waiting');
      expect(result.progress).toBe(50);
      expect(result.result).toEqual({ success: true });
    });

    it('reports an editor export from its own render queue', async () => {
      mockEditorRenderQueueService.getJob.mockResolvedValueOnce({
        ...mockJob,
        id: 'editor_export_1',
      });
      mockVideoQueueService.getJob.mockResolvedValueOnce(null);

      const result = await controller.getJobStatus('editor_export_1');

      expect(result.jobId).toBe('editor_export_1');
      expect(result.state).toBe('waiting');
    });

    it('should check image queue if not in video queue', async () => {
      mockVideoQueueService.getJob.mockResolvedValueOnce(null);
      mockImageQueueService.getJob.mockResolvedValueOnce(mockJob);

      const result = await controller.getJobStatus('job_123');

      expect(result.jobId).toBe('job_123');
    });

    it('should check file queue if not in video or image queue', async () => {
      mockVideoQueueService.getJob.mockResolvedValueOnce(null);
      mockImageQueueService.getJob.mockResolvedValueOnce(null);
      mockFileQueueService.getJob.mockResolvedValueOnce(mockJob);

      const result = await controller.getJobStatus('job_123');

      expect(result.jobId).toBe('job_123');
    });

    it('should check youtube queue if not in other queues', async () => {
      mockVideoQueueService.getJob.mockResolvedValueOnce(null);
      mockImageQueueService.getJob.mockResolvedValueOnce(null);
      mockFileQueueService.getJob.mockResolvedValueOnce(null);
      mockYoutubeQueueService.getJob.mockResolvedValueOnce(mockJob);

      const result = await controller.getJobStatus('job_123');

      expect(result.jobId).toBe('job_123');
    });

    it('rejects a legacy id shared by a failed video job and a completed download', async () => {
      const videoJob = {
        failedReason: 'spawn yt-dlp ENOENT',
        getState: vi.fn().mockResolvedValue('failed'),
        id: '1',
      };
      const downloadJob = {
        getState: vi.fn().mockResolvedValue('completed'),
        id: '1',
        returnvalue: { outputPath: '/tmp/upload.mp4', success: true },
      };
      mockVideoQueueService.getJob.mockResolvedValueOnce(videoJob);
      mockImageQueueService.getJob.mockResolvedValueOnce(null);
      mockFileQueueService.getJob.mockResolvedValueOnce(downloadJob);
      mockYoutubeQueueService.getJob.mockResolvedValueOnce(null);

      await expect(controller.getJobStatus('1')).rejects.toMatchObject({
        message: 'Job ID is ambiguous across processing queues',
        status: 409,
      });
      expect(videoJob.getState).not.toHaveBeenCalled();
      expect(downloadJob.getState).not.toHaveBeenCalled();
    });

    it('should throw 404 if job not found in any queue', async () => {
      mockVideoQueueService.getJob.mockResolvedValueOnce(null);
      mockImageQueueService.getJob.mockResolvedValueOnce(null);
      mockFileQueueService.getJob.mockResolvedValueOnce(null);
      mockYoutubeQueueService.getJob.mockResolvedValueOnce(null);

      await expect(controller.getJobStatus('job_123')).rejects.toMatchObject({
        message: 'Job not found',
        status: 404,
      });
    });

    it('keeps an unexpected queue failure a 500', async () => {
      mockVideoQueueService.getJob.mockRejectedValueOnce(
        new Error('Redis unavailable'),
      );

      await expect(controller.getJobStatus('job_123')).rejects.toMatchObject({
        message: 'Redis unavailable',
        status: 500,
      });
    });

    it('should include failed reason for failed jobs', async () => {
      const failedJob = {
        ...mockJob,
        failedReason: 'Processing failed due to timeout',
      };
      mockVideoQueueService.getJob.mockResolvedValueOnce(failedJob);

      const result = await controller.getJobStatus('job_123');

      expect(result.failedReason).toBe('Processing failed due to timeout');
    });
  });

  // ==========================================================================
  // getQueueStats
  // ==========================================================================
  describe('getQueueStats', () => {
    it('should return statistics for all queues', async () => {
      const result = await controller.getQueueStats();

      expect(result.video).toEqual({
        active: 2,
        completed: 100,
        failed: 1,
        waiting: 5,
      });
      expect(result.image).toEqual({
        active: 1,
        completed: 50,
        failed: 0,
        waiting: 3,
      });
      expect(result.file).toEqual({
        active: 0,
        completed: 75,
        failed: 2,
        waiting: 2,
      });
      expect(result.editorRender).toEqual({
        active: 1,
        completed: 4,
        failed: 0,
        waiting: 2,
      });
      expect(result.timestamp).toBeDefined();
    });

    it('should handle queue stats errors', async () => {
      mockVideoQueueService.getJobCounts.mockRejectedValueOnce(
        new Error('Queue error'),
      );

      await expect(controller.getQueueStats()).rejects.toThrow(HttpException);
    });
  });

  // ==========================================================================
  // generateThumbnail
  // ==========================================================================
  describe('generateThumbnail', () => {
    it('should generate thumbnail successfully', async () => {
      const body = {
        ingredientId: 'ingredient_123',
        timeInSeconds: 5,
        videoUrl: 'https://example.com/video.mp4',
        width: 320,
      };

      const result = await controller.generateThumbnail(body);

      expect(videoThumbnailService.generateThumbnail).toHaveBeenCalledWith(
        'https://example.com/video.mp4',
        'ingredient_123',
        5,
        320,
        undefined,
        undefined,
        undefined,
      );
      expect(result.thumbnailUrl).toBe(
        'https://s3.amazonaws.com/thumbnail.jpg',
      );
      expect(result.ingredientId).toBe('ingredient_123');
    });

    it('should pass the cover title and its style through to the thumbnail service', async () => {
      const coverStyle = {
        title: { accentColor: '#E83B3B', fontFamily: 'INTER_BOLD' },
      };
      await controller.generateThumbnail({
        ingredientId: 'ingredient_123',
        timeInSeconds: 5,
        title: 'Launch day',
        coverStyle,
        videoUrl: 'https://example.com/video.mp4',
        width: 320,
      });

      expect(videoThumbnailService.generateThumbnail).toHaveBeenCalledWith(
        'https://example.com/video.mp4',
        'ingredient_123',
        5,
        320,
        'Launch day',
        undefined,
        coverStyle,
      );
    });

    it('should throw error if videoUrl is missing', async () => {
      const body = { ingredientId: 'ingredient_123' } as Parameters<
        typeof controller.generateThumbnail
      >[0];

      await expect(controller.generateThumbnail(body)).rejects.toThrow(
        HttpException,
      );
      await expect(controller.generateThumbnail(body)).rejects.toThrow(
        'videoUrl and ingredientId are required',
      );
    });

    it('should throw error if ingredientId is missing', async () => {
      const body = {
        videoUrl: 'https://example.com/video.mp4',
      } as Parameters<typeof controller.generateThumbnail>[0];

      await expect(controller.generateThumbnail(body)).rejects.toThrow(
        HttpException,
      );
      await expect(controller.generateThumbnail(body)).rejects.toThrow(
        'videoUrl and ingredientId are required',
      );
    });

    it('should handle thumbnail generation errors', async () => {
      mockVideoThumbnailService.generateThumbnail.mockRejectedValueOnce(
        new Error('Thumbnail generation failed'),
      );

      const body = {
        ingredientId: 'ingredient_123',
        videoUrl: 'https://example.com/video.mp4',
      };

      await expect(controller.generateThumbnail(body)).rejects.toThrow(
        HttpException,
      );
    });
  });

  // ==========================================================================
  // resizeImage
  // ==========================================================================
  describe('resizeImage', () => {
    it('should resize base64 image data successfully', async () => {
      const source = Buffer.from('image-data');
      const result = await controller.resizeImage({
        height: 600,
        imageData: source.toString('base64'),
        width: 800,
      });

      expect(filesService.resizeImage).toHaveBeenCalledWith(source, {
        height: 600,
        width: 800,
      });
      expect(result).toEqual({
        data: Buffer.from('resized-image-data').toString('base64'),
        height: 600,
        size: Buffer.from('resized-image-data').length,
        width: 800,
      });
    });

    it('should resize image URL input successfully', async () => {
      guardedFetch.mockResolvedValueOnce(new Response('downloaded-image'));

      await controller.resizeImage({
        height: 600,
        imageUrl: 'https://example.com/image.png',
        width: 800,
      });

      expect(guardedFetch).toHaveBeenCalledWith(
        'https://example.com/image.png',
        expect.anything(),
        {},
      );
      expect(filesService.resizeImage).toHaveBeenCalledWith(
        Buffer.from('downloaded-image'),
        {
          height: 600,
          width: 800,
        },
      );
    });

    it('should reject missing image input', async () => {
      await expect(
        controller.resizeImage({ height: 600, width: 800 }),
      ).rejects.toThrow('imageData or imageUrl is required');
    });

    it('should reject invalid dimensions', async () => {
      await expect(
        controller.resizeImage({
          height: 600,
          imageData: Buffer.from('image-data').toString('base64'),
          width: 0,
        }),
      ).rejects.toThrow('width must be a positive number');
    });
  });

  // ==========================================================================
  // splitImage
  // ==========================================================================
  describe('splitImage', () => {
    it('should split image successfully', async () => {
      guardedFetch.mockResolvedValueOnce(new Response('image-data'));

      const body = {
        borderInset: 10,
        gridCols: 2,
        gridRows: 2,
        imageUrl: 'https://example.com/contact-sheet.png',
      };

      const result = await controller.splitImage(body);

      expect(imagesSplitService.splitImage).toHaveBeenCalled();
      expect(result.frames).toHaveLength(4);
      expect(result.count).toBe(4);
      expect(result.gridRows).toBe(2);
      expect(result.gridCols).toBe(2);
    });

    it('should throw error if imageUrl is missing', async () => {
      const body = { gridCols: 2, gridRows: 2 } as Parameters<
        typeof controller.splitImage
      >[0];

      await expect(controller.splitImage(body)).rejects.toThrow(HttpException);
      await expect(controller.splitImage(body)).rejects.toThrow(
        'imageUrl, gridRows, and gridCols are required',
      );
    });

    it('should throw error if grid dimensions are invalid (< 2)', async () => {
      const body = {
        gridCols: 2,
        gridRows: 1,
        imageUrl: 'https://example.com/image.png',
      };

      await expect(controller.splitImage(body)).rejects.toThrow(HttpException);
      await expect(controller.splitImage(body)).rejects.toThrow(
        'gridRows and gridCols must be between 2 and 4',
      );
    });

    it('should throw error if grid dimensions are invalid (> 4)', async () => {
      const body = {
        gridCols: 2,
        gridRows: 5,
        imageUrl: 'https://example.com/image.png',
      };

      await expect(controller.splitImage(body)).rejects.toThrow(HttpException);
      await expect(controller.splitImage(body)).rejects.toThrow(
        'gridRows and gridCols must be between 2 and 4',
      );
    });

    it('should use default border inset of 10 when not provided', async () => {
      guardedFetch.mockResolvedValueOnce(new Response('image-data'));

      const body = {
        gridCols: 2,
        gridRows: 2,
        imageUrl: 'https://example.com/image.png',
      };

      await controller.splitImage(body);

      expect(imagesSplitService.splitImage).toHaveBeenCalledWith(
        expect.any(Buffer),
        2,
        2,
        10,
      );
    });

    it('should handle image download errors', async () => {
      guardedFetch.mockRejectedValueOnce(new Error('Download failed'));

      const body = {
        gridCols: 2,
        gridRows: 2,
        imageUrl: 'https://example.com/image.png',
      };

      await expect(controller.splitImage(body)).rejects.toThrow(HttpException);
    });
  });

  // ==========================================================================
  // getFileMetadata
  // ==========================================================================
  describe('getFileMetadata', () => {
    it('should return metadata for local file', async () => {
      const body = { filePath: '/path/to/video.mp4' };

      const result = await controller.getFileMetadata(body);

      expect(ffmpegService.getVideoMetadata).toHaveBeenCalledWith(
        '/path/to/video.mp4',
      );
      expect(mockTempFileCleanupCron.cleanupTempFiles).toHaveBeenCalledOnce();
      expect(result.format.duration).toBe('120');
      expect(result.streams[0]).toMatchObject({ height: 1080, width: 1920 });
    });

    it('should download and return metadata for URL', async () => {
      guardedFetch.mockResolvedValueOnce(
        new Response('video-data', {
          headers: { 'content-type': 'video/mp4' },
        }),
      );

      const body = { url: 'https://example.com/video.mp4' };

      const result = await controller.getFileMetadata(body);

      expect(guardedFetch).toHaveBeenCalledWith(
        'https://example.com/video.mp4',
        { signal: expect.any(AbortSignal) },
        {},
      );
      expect(result.format.duration).toBe('120');
    });

    it('should throw error if neither filePath nor url provided', async () => {
      const body = {};

      await expect(controller.getFileMetadata(body)).rejects.toThrow(
        HttpException,
      );
      await expect(controller.getFileMetadata(body)).rejects.toThrow(
        'Either filePath or url is required',
      );
    });

    it('should handle 404 error when downloading URL', async () => {
      guardedFetch.mockResolvedValueOnce(
        new Response('Not found', { status: 404 }),
      );

      const body = { url: 'https://example.com/nonexistent.mp4' };

      await expect(controller.getFileMetadata(body)).rejects.toThrow(
        HttpException,
      );
    });

    it('should handle 403 error when downloading URL', async () => {
      guardedFetch.mockResolvedValueOnce(
        new Response('Forbidden', { status: 403 }),
      );

      const body = { url: 'https://example.com/protected.mp4' };

      await expect(controller.getFileMetadata(body)).rejects.toThrow(
        HttpException,
      );
    });

    it('should handle file size exceeded error', async () => {
      guardedFetch.mockResolvedValueOnce(
        new Response('large', {
          headers: { 'content-length': String(301 * 1024 * 1024) },
        }),
      );

      const body = { url: 'https://example.com/large-file.mp4' };

      await expect(controller.getFileMetadata(body)).rejects.toMatchObject({
        status: 413,
      });
    });

    it('should handle ValidationException for non-existent file', async () => {
      const error = new Error('File does not exist');
      error.name = 'ValidationException';
      mockFFmpegService.getVideoMetadata.mockRejectedValueOnce(error);

      const body = { filePath: '/nonexistent/path.mp4' };

      await expect(controller.getFileMetadata(body)).rejects.toThrow(
        HttpException,
      );
    });

    it.each([
      {
        error: new Error('File does not exist'),
        expectedMessage: 'File not accessible: File does not exist',
        expectedStatus: 400,
      },
      {
        error: 'File does not exist',
        expectedMessage: 'Failed to get file metadata',
        expectedStatus: 500,
      },
      {
        error: { message: 'File does not exist' },
        expectedMessage: 'File does not exist',
        expectedStatus: 500,
      },
      {
        error: new Error(''),
        expectedMessage: 'Failed to get file metadata',
        expectedStatus: 500,
      },
    ])(
      'preserves metadata error behavior for $error',
      async ({ error, expectedMessage, expectedStatus }) => {
        mockFFmpegService.getVideoMetadata.mockRejectedValueOnce(error);

        await expect(
          controller.getFileMetadata({ filePath: '/path/to/video.mp4' }),
        ).rejects.toMatchObject({
          response: expectedMessage,
          status: expectedStatus,
        });
      },
    );
  });

  // ==========================================================================
  // getTempFile
  // ==========================================================================
  describe('getTempFile', () => {
    it('should return temp file', async () => {
      const fs = nodeFs as unknown as Record<string, ReturnType<typeof vi.fn>>;
      fs.existsSync.mockReturnValue(true);
      fs.readFileSync.mockReturnValue(Buffer.from('test-content'));

      const result = await controller.getTempFile('test-file.mp4');

      expect(result.buffer).toBeDefined();
      expect(result.contentType).toBe('video/mp4');
      expect(result.filename).toBe('test-file.mp4');
    });

    it('should throw error for path traversal attempt', async () => {
      const path = nodePath as unknown as Record<
        string,
        ReturnType<typeof vi.fn>
      >;
      path.resolve.mockImplementation((...args: string[]) => args.join('/'));

      // Mock to simulate path traversal detection
      const fs = nodeFs as unknown as Record<string, ReturnType<typeof vi.fn>>;
      fs.existsSync.mockReturnValue(false);

      await expect(
        controller.getTempFile('../../../etc/passwd'),
      ).rejects.toThrow(HttpException);
    });

    it('should throw 404 if file not found', async () => {
      const fs = nodeFs as unknown as Record<string, ReturnType<typeof vi.fn>>;
      fs.existsSync.mockReturnValue(false);

      await expect(controller.getTempFile('nonexistent.mp4')).rejects.toThrow(
        HttpException,
      );
    });

    it('should detect correct content type for image files', async () => {
      const fs = nodeFs as unknown as Record<string, ReturnType<typeof vi.fn>>;
      fs.existsSync.mockReturnValue(true);
      fs.readFileSync.mockReturnValue(Buffer.from('test-content'));

      const result = await controller.getTempFile('test-image.jpg');

      expect(result.contentType).toBe('image/jpg');
    });
  });

  // ==========================================================================
  // cleanupTempFiles
  // ==========================================================================
  describe('cleanupTempFiles', () => {
    it('should cleanup temp files successfully', async () => {
      const result = await controller.cleanupTempFiles();

      expect(tempFileCleanupCron.manualCleanup).toHaveBeenCalled();
      expect(result.filesDeleted).toBe(5);
      expect(result.totalFiles).toBe(10);
    });

    it('should handle cleanup errors', async () => {
      mockTempFileCleanupCron.manualCleanup.mockRejectedValueOnce(
        new Error('Cleanup failed'),
      );

      await expect(controller.cleanupTempFiles()).rejects.toThrow(
        HttpException,
      );
    });
  });

  // ==========================================================================
  // uploadFile
  // ==========================================================================
  describe('uploadFile', () => {
    it('should upload file from path', async () => {
      const body = {
        key: 'test-file.mp4',
        source: { path: '/path/to/file.mp4', type: 'file' as const },
        type: 'video',
      };

      const result = await controller.uploadFile(body);

      expect(uploadService.uploadToS3).toHaveBeenCalledWith(
        'test-file.mp4',
        'video',
        { path: '/path/to/file.mp4', type: 'file' },
      );
      expect(result.publicUrl).toBeDefined();
    });

    it('should upload file from URL', async () => {
      const body = {
        key: 'test-file.mp4',
        source: { type: 'url' as const, url: 'https://example.com/video.mp4' },
        type: 'video',
      };

      const result = await controller.uploadFile(body);

      expect(uploadService.uploadToS3).toHaveBeenCalled();
      expect(result.publicUrl).toBeDefined();
    });

    it('should upload file from base64', async () => {
      const body = {
        key: 'test-file.mp4',
        source: {
          contentType: 'video/mp4',
          data: 'dGVzdC1kYXRh',
          type: 'base64' as const,
        },
        type: 'video',
      };

      const result = await controller.uploadFile(body);

      expect(uploadService.uploadToS3).toHaveBeenCalled();
      expect(result.publicUrl).toBeDefined();
    });

    it('should upload file from buffer (base64 encoded)', async () => {
      const body = {
        key: 'test-file.mp4',
        source: {
          contentType: 'video/mp4',
          data: 'dGVzdC1kYXRh', // base64 encoded
          type: 'buffer' as const,
        },
        type: 'video',
      };

      const result = await controller.uploadFile(body);

      expect(uploadService.uploadToS3).toHaveBeenCalledWith(
        'test-file.mp4',
        'video',
        expect.objectContaining({
          data: expect.any(Buffer),
          type: 'buffer',
        }),
      );
      expect(result.publicUrl).toBeDefined();
    });

    it('should throw error if required fields are missing', async () => {
      const body = { key: 'test.mp4' } as Parameters<
        typeof controller.uploadFile
      >[0];

      await expect(controller.uploadFile(body)).rejects.toThrow(HttpException);
      await expect(controller.uploadFile(body)).rejects.toThrow(
        'key, type, and source are required',
      );
    });

    it('should throw error for invalid URL', async () => {
      const body = {
        key: 'test-file.mp4',
        source: { type: 'url' as const, url: 'not-a-valid-url' },
        type: 'video',
      };

      await expect(controller.uploadFile(body)).rejects.toThrow(HttpException);
      await expect(controller.uploadFile(body)).rejects.toThrow('Invalid URL');
    });

    it('should throw error for empty URL in url source', async () => {
      const body = {
        key: 'test-file.mp4',
        source: { type: 'url' as const, url: '' },
        type: 'video',
      };

      await expect(controller.uploadFile(body)).rejects.toThrow(HttpException);
    });

    it('should handle upload errors', async () => {
      mockUploadService.uploadToS3.mockRejectedValueOnce(
        new Error('Upload failed'),
      );

      const body = {
        key: 'test-file.mp4',
        source: { path: '/path/to/file.mp4', type: 'file' as const },
        type: 'video',
      };

      await expect(controller.uploadFile(body)).rejects.toThrow(HttpException);
    });
  });

  describe('uploadMultipart', () => {
    it('uploads from the disk path and unlinks the temp file', async () => {
      const file = {
        mimetype: 'video/mp4',
        originalname: 'clip.mp4',
        path: 'nested/clip.mp4',
        size: 2048,
      } as Express.Multer.File;
      const containedPath = nodePath.join(
        FILES_TMP_ROOT,
        'multipart-uploads',
        file.path,
      );

      const result = await controller.uploadMultipart(file, {
        key: 'test-file.mp4',
        type: 'videos',
      });

      expect(uploadService.uploadToS3).toHaveBeenCalledWith(
        'test-file.mp4',
        'videos',
        { path: containedPath, type: 'file' },
      );
      expect(result.publicUrl).toBeDefined();
      expect(fsMock.unlinkSync).toHaveBeenCalledWith(containedPath);
    });

    it('renames an extensionless temp file from the declared content type', async () => {
      const file = {
        mimetype: 'application/octet-stream',
        originalname: 'upload',
        path: 'nested/uuid',
        size: 2048,
      } as Express.Multer.File;
      const containedPath = nodePath.join(
        FILES_TMP_ROOT,
        'multipart-uploads',
        file.path,
      );

      await controller.uploadMultipart(file, {
        contentType: 'image/jpeg',
        key: 'photo',
        type: 'images',
      });

      expect(fsMock.renameSync).toHaveBeenCalledWith(
        containedPath,
        `${containedPath}.jpg`,
      );
      expect(uploadService.uploadToS3).toHaveBeenCalledWith('photo', 'images', {
        path: `${containedPath}.jpg`,
        type: 'file',
      });
    });

    it.each([
      '../outside.mp4',
      'nested\\outside.mp4',
      'nested/%2e%2e/outside.mp4',
      'nested/%252e%252e/outside.mp4',
    ])(
      'rejects unsafe multipart temp path %s before storage',
      async (filePath) => {
        const file = {
          mimetype: 'video/mp4',
          originalname: 'clip.mp4',
          path: filePath,
          size: 2048,
        } as Express.Multer.File;

        await expect(
          controller.uploadMultipart(file, {
            key: 'test-file.mp4',
            type: 'videos',
          }),
        ).rejects.toThrow(HttpException);

        expect(uploadService.uploadToS3).not.toHaveBeenCalled();
        expect(fsMock.existsSync).not.toHaveBeenCalled();
        expect(fsMock.renameSync).not.toHaveBeenCalled();
      },
    );

    it('rejects a missing file before contacting storage', async () => {
      await expect(
        controller.uploadMultipart(
          undefined as unknown as Express.Multer.File,
          {
            key: 'test-file.mp4',
            type: 'videos',
          },
        ),
      ).rejects.toThrow('key, type, and file are required');
      expect(uploadService.uploadToS3).not.toHaveBeenCalled();
    });
  });

  // ==========================================================================
  // downloadFile
  // ==========================================================================
  describe('downloadFile', () => {
    it('should download file successfully', async () => {
      const mockRes = {
        set: vi.fn(),
      } as unknown as Response;

      const result = await controller.downloadFile(
        'video',
        'test.mp4',
        mockRes,
      );

      expect(s3Service.generateS3Key).toHaveBeenCalledWith('video', 'test.mp4');
      expect(s3Service.getFileStream).toHaveBeenCalled();
      expect(mockRes.set).toHaveBeenCalledWith(
        expect.objectContaining({
          'Content-Type': 'video/mp4',
        }),
      );
      expect(result).toBeInstanceOf(StreamableFile);
    });

    it('should handle non-string key parameter', async () => {
      const mockRes = {
        set: vi.fn(),
      } as unknown as Response;

      // A malformed route param: the controller stringifies whatever arrives.
      const malformedKey = { path: 'test.mp4' } as unknown as string;
      await controller.downloadFile('video', malformedKey, mockRes);

      expect(s3Service.generateS3Key).toHaveBeenCalledWith(
        'video',
        '[object Object]',
      );
    });

    it('should handle S3 download errors', async () => {
      mockS3Service.getFileStream.mockRejectedValueOnce(new Error('S3 error'));

      const mockRes = {
        set: vi.fn(),
      } as unknown as Response;

      await expect(
        controller.downloadFile('video', 'test.mp4', mockRes),
      ).rejects.toThrow(HttpException);
    });
  });

  // ==========================================================================
  // copyFile
  // ==========================================================================
  describe('copyFile', () => {
    it('should copy file successfully', async () => {
      const body = {
        destinationKey: 'dest.mp4',
        destinationType: 'video',
        sourceKey: 'source.mp4',
        sourceType: 'video',
      };

      const result = await controller.copyFile(body);

      expect(s3Service.copyFile).toHaveBeenCalled();
      expect(result.success).toBe(true);
      expect(result.publicUrl).toBeDefined();
    });

    it.each(['banners', 'logos'])(
      'copies into the CDN root for %s, where an upload and the brand kit read it',
      async (destinationType) => {
        const result = await controller.copyFile({
          destinationKey: 'asset-1',
          destinationType,
          sourceKey: 'image-1.png',
          sourceType: 'images',
        });

        expect(s3Service.copyFile).toHaveBeenCalledWith(
          'ingredients/images/image-1.png',
          `${destinationType}/asset-1`,
        );
        expect(result.destinationKey).toBe(`${destinationType}/asset-1`);
      },
    );

    it('should copy file without types (full S3 keys)', async () => {
      const body = {
        destinationKey: 'ingredients/video/dest.mp4',
        sourceKey: 'ingredients/video/source.mp4',
      };

      const result = await controller.copyFile(body);

      expect(s3Service.copyFile).toHaveBeenCalledWith(
        'ingredients/video/source.mp4',
        'ingredients/video/dest.mp4',
      );
      expect(result.success).toBe(true);
    });

    it('should throw error if sourceKey is missing', async () => {
      const body = { destinationKey: 'dest.mp4' } as Parameters<
        typeof controller.copyFile
      >[0];

      await expect(controller.copyFile(body)).rejects.toThrow(HttpException);
      await expect(controller.copyFile(body)).rejects.toThrow(
        'sourceKey and destinationKey are required',
      );
    });

    it('should throw error if destinationKey is missing', async () => {
      const body = { sourceKey: 'source.mp4' } as Parameters<
        typeof controller.copyFile
      >[0];

      await expect(controller.copyFile(body)).rejects.toThrow(HttpException);
    });

    it('should handle S3 copy errors', async () => {
      mockS3Service.copyFile.mockRejectedValueOnce(new Error('Copy failed'));

      const body = {
        destinationKey: 'dest.mp4',
        sourceKey: 'source.mp4',
      };

      await expect(controller.copyFile(body)).rejects.toThrow(HttpException);
    });
  });

  // ==========================================================================
  // getPresignedUploadUrl
  // ==========================================================================
  describe('getPresignedUploadUrl', () => {
    it('should return presigned upload URL', async () => {
      const body = {
        contentType: 'video/mp4',
        filename: 'test.mp4',
        type: 'video',
      };

      const result = await controller.getPresignedUploadUrl(body);

      expect(s3Service.generateS3Key).toHaveBeenCalledWith('video', 'test.mp4');
      expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledWith(
        expect.any(String),
        'video/mp4',
        3600,
        undefined,
      );
      expect(result.uploadUrl).toBe('https://s3.presigned.upload.url');
      expect(result.publicUrl).toBe('https://s3.public.url');
      expect(result.expiresIn).toBe(3600);
    });

    it('should forward the declared content length to the signer', async () => {
      await controller.getPresignedUploadUrl({
        contentLength: 4096,
        contentType: 'image/png',
        filename: 'a.png',
        type: 'image',
      });

      expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledWith(
        expect.any(String),
        'image/png',
        3600,
        4096,
      );
    });

    it.each([0, -5, 1.5, Number.NaN])(
      'should reject content length %s with 400',
      async (contentLength) => {
        await expect(
          controller.getPresignedUploadUrl({
            contentLength,
            contentType: 'image/png',
            filename: 'a.png',
            type: 'image',
          }),
        ).rejects.toMatchObject({ status: 400 });
        expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
      },
    );

    it('should handle presigned URL errors', async () => {
      mockS3Service.getPresignedUploadUrl.mockRejectedValueOnce(
        new Error('Presigned URL error'),
      );

      const body = {
        contentType: 'video/mp4',
        filename: 'test.mp4',
        type: 'video',
      };

      await expect(controller.getPresignedUploadUrl(body)).rejects.toThrow(
        HttpException,
      );
    });
  });

  // ==========================================================================
  // getPresignedDownloadUrl
  // ==========================================================================
  describe('getPresignedDownloadUrl', () => {
    it('should return presigned download URL', async () => {
      const result = await controller.getPresignedDownloadUrl(
        'video',
        'test.mp4',
      );

      expect(s3Service.generateS3Key).toHaveBeenCalledWith('video', 'test.mp4');
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith(
        expect.any(String),
        3600,
      );
      expect(result.downloadUrl).toBe('https://s3.presigned.download.url');
      expect(result.expiresIn).toBe(3600);
    });

    it('should preserve Skills Pro registry keys for presigned downloads', async () => {
      const result = await controller.getPresignedDownloadUrl(
        'skills',
        'skills/v1/content-factory-pro/1.0.0/skill.zip',
      );

      expect(s3Service.generateS3Key).not.toHaveBeenCalled();
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith(
        'skills/v1/content-factory-pro/1.0.0/skill.zip',
        3600,
      );
      expect(result.key).toBe('skills/v1/content-factory-pro/1.0.0/skill.zip');
    });

    it('should reject Skills Pro keys outside the registry prefix', async () => {
      let caughtError: unknown;

      try {
        await controller.getPresignedDownloadUrl('skills', 'private/skill.zip');
      } catch (error) {
        caughtError = error;
      }

      expect(caughtError).toBeInstanceOf(HttpException);
      expect((caughtError as HttpException).getStatus()).toBe(400);
      expect(s3Service.generateS3Key).not.toHaveBeenCalled();
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it('should handle presigned download URL errors', async () => {
      mockS3Service.getPresignedDownloadUrl.mockRejectedValueOnce(
        new Error('Presigned URL error'),
      );

      await expect(
        controller.getPresignedDownloadUrl('video', 'test.mp4'),
      ).rejects.toThrow(HttpException);
    });
  });
});
