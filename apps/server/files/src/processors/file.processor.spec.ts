import { DEFAULT_DOWNLOAD_MAX_BYTES } from '@files/constants/download.constants';
import { FileProcessor } from '@files/processors/file.processor';
import { downloadPublicMediaToFile } from '@files/services/audio-overlay/media-download';
import type { FileJobData } from '@files/shared/interfaces/job.interface';
import type { Job } from 'bullmq';

vi.mock('node:fs', () => {
  const promises = {
    rm: vi.fn().mockResolvedValue(undefined),
    stat: vi.fn().mockResolvedValue({ size: 9 }),
  };
  return { default: { promises }, promises };
});

vi.mock('@files/services/audio-overlay/media-download', () => ({
  downloadPublicMediaToFile: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('sharp', () => ({
  default: vi.fn(() => ({
    jpeg: vi.fn().mockReturnThis(),
    resize: vi.fn().mockReturnThis(),
    rotate: vi.fn().mockReturnThis(),
    toFile: vi.fn().mockResolvedValue(undefined),
  })),
}));

import * as fs from 'node:fs';

function createMockJob(name: string, data: FileJobData): Job<FileJobData> {
  return {
    data,
    id: 'job-1',
    name,
    updateProgress: vi.fn().mockResolvedValue(undefined),
  } as unknown as Job<FileJobData>;
}

function createJobData(overrides: Partial<FileJobData> = {}): FileJobData {
  return {
    createdAt: new Date(),
    id: 'job-data-1',
    ingredientId: 'ingredient-1',
    metadata: { websocketUrl: 'ws://localhost' },
    organizationId: 'org-1',
    params: {},
    room: 'room-1',
    type: 'download-file',
    userId: 'user-1',
    ...overrides,
  } as FileJobData;
}

describe('FileProcessor', () => {
  let processor: FileProcessor;
  let configService: {
    ingredientsEndpoint: string;
    get: ReturnType<typeof vi.fn>;
  };
  let ffmpegService: {
    getTempPath: ReturnType<typeof vi.fn>;
  };
  let logger: {
    log: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
  let s3Service: {
    getPresignedDownloadUrlForStoredKey: ReturnType<typeof vi.fn>;
  };
  let websocketService: { sendProgress: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();

    configService = {
      get: vi.fn(),
      ingredientsEndpoint: 'https://api.example.com/ingredients',
    };
    ffmpegService = {
      getTempPath: vi.fn((type: string, id: string) => `/tmp/${type}-${id}`),
    };
    logger = { error: vi.fn(), log: vi.fn() };
    s3Service = { getPresignedDownloadUrlForStoredKey: vi.fn() };
    websocketService = { sendProgress: vi.fn() };

    processor = new FileProcessor(
      configService as never,
      ffmpegService as never,
      logger as never,
      s3Service as never,
      websocketService as never,
    );
  });

  describe('process', () => {
    it('routes download-file jobs to handleDownloadFile', async () => {
      const job = createMockJob(
        'download-file',
        createJobData({ params: { url: 'https://example.com/a.bin' } }),
      );

      const result = await processor.process(job);

      expect(result).toMatchObject({ success: true });
    });

    it.each([
      'cleanup-temp-files',
      'upload-to-s3',
      'add-watermark',
      'create-clips',
      'add-captions-overlay',
      'unknown-job',
    ])('fails a queued %s job without running it', async (name) => {
      const job = createMockJob(name, createJobData());

      await expect(processor.process(job)).rejects.toThrow(
        `Unknown file job type: ${name}`,
      );
    });
  });

  describe('handleDownloadFile', () => {
    it('streams a binary file to the temp directory and reports its size', async () => {
      const job = createMockJob(
        'download-file',
        createJobData({
          params: {
            index: 0,
            type: 'voices',
            url: 'https://example.com/a.mp3',
          },
        }),
      );

      const result = await processor.handleDownloadFile(job);

      expect(downloadPublicMediaToFile).toHaveBeenCalledWith(
        'https://example.com/a.mp3',
        result.outputPath,
        expect.any(Number),
        configService,
      );
      expect(result).toMatchObject({ size: 9, success: true });
      expect(result.outputPath).toContain('voices-ingredient-1');
    });

    it('re-encodes an image and removes the downloaded source', async () => {
      const job = createMockJob(
        'download-file',
        createJobData({
          params: {
            index: 0,
            type: 'images',
            url: 'https://example.com/a.jpg',
          },
        }),
      );

      const result = await processor.handleDownloadFile(job);

      expect(result.success).toBe(true);
      expect(fs.promises.rm).toHaveBeenCalledWith(
        `${result.outputPath}.source`,
        { force: true },
      );
    });

    it('reports download progress via updateProgress', async () => {
      const job = createMockJob(
        'download-file',
        createJobData({
          params: {
            index: 0,
            type: 'voices',
            url: 'https://example.com/a.mp3',
          },
        }),
      );

      const percents: number[] = [];
      websocketService.sendProgress.mockImplementation(
        (_ingredientId: string, update: { progress: number }) => {
          percents.push(update.progress);
        },
      );

      await processor.handleDownloadFile(job);

      expect(percents).toEqual([0, 100]);
    });

    it('logs and rethrows when the download fails', async () => {
      vi.mocked(downloadPublicMediaToFile).mockRejectedValueOnce(
        new Error('network down'),
      );
      const job = createMockJob(
        'download-file',
        createJobData({
          params: { url: 'https://example.com/a.mp3' },
        }),
      );

      await expect(processor.handleDownloadFile(job)).rejects.toThrow(
        'network down',
      );
    });
  });

  it('signs the exact queued stored key fresh at execution and ignores stale URLs', async () => {
    const key = 'ingredients/videos/raw%2Fsource?#.mp4';
    const sign = vi
      .fn()
      .mockResolvedValue('https://s3.example/actual?Signature=fresh');
    Object.defineProperty(processor, 's3Service', {
      value: { ...s3Service, getPresignedDownloadUrlForStoredKey: sign },
    });
    await processor.handleDownloadFile(
      createMockJob(
        'download-file',
        createJobData({
          params: {
            type: 'videos',
            sourceStorageKey: key,
            url: 'https://stale.example/expired',
          },
        }),
      ),
    );
    expect(sign).toHaveBeenCalledWith(key, 300);
    expect(downloadPublicMediaToFile).toHaveBeenCalledWith(
      'https://s3.example/actual?Signature=fresh',
      expect.any(String),
      DEFAULT_DOWNLOAD_MAX_BYTES,
      expect.anything(),
    );
  });

  it('fails closed on an old tenant ID URL when authorized delivery is enabled', async () => {
    Object.defineProperty(processor, 'configService', {
      value: {
        isAuthorizedMediaDeliveryEnabled: true,
        ingredientsEndpoint: 'https://api.example.com/ingredients',
      },
    });
    await expect(
      processor.handleDownloadFile(
        createMockJob(
          'download-file',
          createJobData({
            params: {
              type: 'videos',
              url: 'https://api.example.com/ingredients/videos/old-id',
            },
          }),
        ),
      ),
    ).rejects.toThrow('canonical');
    expect(downloadPublicMediaToFile).not.toHaveBeenCalled();
  });
});
