import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { FileRuntimeSettingsService } from '@files/services/runtime-settings/file-runtime-settings.service';
import { UploadService } from '@files/services/upload/upload.service';
import type { StorageProvider } from '@genfeedai/storage';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('UploadService source file after upload (real disk)', () => {
  let directory: string;
  let source: string;
  let uploadFromFile: ReturnType<typeof vi.fn>;
  let service: UploadService;

  beforeEach(() => {
    mkdirSync(FILES_TMP_ROOT, { recursive: true });
    directory = mkdtempSync(path.join(FILES_TMP_ROOT, 'discard-source-'));
    source = path.join(directory, 'output.mp4');
    writeFileSync(source, 'video');
    uploadFromFile = vi.fn(async (key: string) => key);

    service = new UploadService(
      {
        get: async () => ({ imageCompressionQuality: 85 }),
      } as unknown as FileRuntimeSettingsService,
      asConfigService({ get: () => undefined }),
      {
        getVideoMetadata: async () => ({ format: {}, streams: [] }),
      } as unknown as FFmpegService,
      createMockLogger(),
      {
        getUrl: (key: string) => `https://cdn.example.com/${key}`,
        uploadFromFile,
      } as unknown as StorageProvider,
    );
  });

  afterEach(() => {
    rmSync(directory, { force: true, recursive: true });
  });

  it('deletes the source file once stored when the caller asks', async () => {
    await service.uploadToS3('video-1', 'videos', {
      discardAfterUpload: true,
      path: source,
      type: 'file',
    });

    expect(existsSync(source)).toBe(false);
  });

  it('keeps the source file when the caller does not ask', async () => {
    await service.uploadToS3('video-1', 'videos', {
      path: source,
      type: 'file',
    });

    expect(existsSync(source)).toBe(true);
  });

  it('keeps the source file when storing it fails', async () => {
    uploadFromFile.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(
      service.uploadToS3('video-1', 'videos', {
        discardAfterUpload: true,
        path: source,
        type: 'file',
      }),
    ).rejects.toThrow('storage unavailable');

    expect(existsSync(source)).toBe(true);
  });
});
