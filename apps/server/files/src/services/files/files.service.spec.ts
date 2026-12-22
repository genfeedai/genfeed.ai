import path from 'node:path';
import { ConfigService } from '@files/config/config.service';
import { FilesService } from '@files/services/files/files.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';
import sharp from 'sharp';
import type { Mock, Mocked } from 'vitest';

vi.mock('fs');
vi.mock('sharp');
vi.mock('axios');

const childProcessMock = vi.hoisted(() => ({
  execFile: vi.fn(),
  spawn: vi.fn(),
}));
vi.mock('node:child_process', () => childProcessMock);

import { execFile, spawn } from 'node:child_process';
import * as fs from 'node:fs';

/** Stands in for an ffmpeg that writes more than a stderr pipe holds. */
async function mockChattyFfmpegProcess() {
  const childProcess =
    await vi.importActual<typeof import('node:child_process')>(
      'node:child_process',
    );
  (spawn as Mock).mockImplementation(() =>
    childProcess.spawn(process.execPath, [
      '-e',
      "process.stderr.write('x'.repeat(4_000_000))",
    ]),
  );
}

/** Sets up `spawn` so the real (non-mocked) `runFfmpeg` resolves successfully. */
function mockSuccessfulFfmpegProcess() {
  (spawn as Mock).mockReturnValue({
    on: vi.fn((event: string, callback: (code: number) => void) => {
      if (event === 'close') {
        callback(0);
      }
    }),
  });
}

/** Sets up `spawn` so the real `runFfmpeg` rejects with a non-zero exit code. */
function mockFailingFfmpegProcess(code = 1) {
  (spawn as Mock).mockReturnValue({
    on: vi.fn((event: string, callback: (code: number) => void) => {
      if (event === 'close') {
        callback(code);
      }
    }),
  });
}

describe('FilesService', () => {
  let service: FilesService;
  let loggerService: Mocked<LoggerService>;

  const mockBuffer = Buffer.from('test');
  const mockIngredientId = 'test-ingredient-123';

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FilesService,
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn(),
            ingredientsEndpoint: 'https://api.example.com/ingredients',
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<FilesService>(FilesService);
    loggerService = module.get(LoggerService);

    vi.clearAllMocks();
    (fs.existsSync as Mock).mockReturnValue(true);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getPath', () => {
    it('should create directory if it does not exist', () => {
      const type = 'images';
      const expectedPath = path.resolve(
        'public',
        'tmp',
        type,
        mockIngredientId,
      );

      (fs.existsSync as Mock).mockReturnValue(false);
      (fs.mkdirSync as Mock).mockImplementation(() => {
        /* noop */
      });

      const result = service.getPath(type, mockIngredientId);

      expect(fs.existsSync).toHaveBeenCalledWith(expectedPath);
      expect(fs.mkdirSync).toHaveBeenCalledWith(expectedPath, {
        recursive: true,
      });
      expect(result).toBe(expectedPath);
    });

    it('should return existing path without creating directory', () => {
      const type = 'videos';
      const expectedPath = path.resolve(
        'public',
        'tmp',
        type,
        mockIngredientId,
      );

      (fs.existsSync as Mock).mockReturnValue(true);

      const result = service.getPath(type, mockIngredientId);

      expect(fs.existsSync).toHaveBeenCalledWith(expectedPath);
      expect(fs.mkdirSync).not.toHaveBeenCalled();
      expect(result).toBe(expectedPath);
    });
  });

  describe('resizeImage', () => {
    it('should resize image with correct dimensions', async () => {
      const target = { height: 600, width: 800 };
      const mockResizedBuffer = Buffer.from('resized');

      const mockSharpInstance = {
        resize: vi.fn().mockReturnThis(),
        rotate: vi.fn().mockReturnThis(),
        toBuffer: vi.fn().mockResolvedValue(mockResizedBuffer),
      };

      (sharp as unknown as Mock).mockReturnValue(mockSharpInstance);

      const result = await service.resizeImage(mockBuffer, target);

      expect(sharp).toHaveBeenCalledWith(
        mockBuffer,
        expect.objectContaining({ limitInputPixels: expect.any(Number) }),
      );
      expect(mockSharpInstance.resize).toHaveBeenCalledWith(
        target.width,
        target.height,
        { fit: 'cover' },
      );
      expect(mockSharpInstance.toBuffer).toHaveBeenCalled();
      expect(result).toBe(mockResizedBuffer);
    });

    it('should handle resize errors', async () => {
      const target = { height: 600, width: 800 };
      const mockError = new Error('Resize failed');

      const mockSharpInstance = {
        resize: vi.fn().mockReturnThis(),
        rotate: vi.fn().mockReturnThis(),
        toBuffer: vi.fn().mockRejectedValue(mockError),
      };

      (sharp as unknown as Mock).mockReturnValue(mockSharpInstance);

      await expect(service.resizeImage(mockBuffer, target)).rejects.toThrow(
        'Resize failed',
      );
    });
  });

  describe('resizeVideo', () => {
    it('should resize video with correct dimensions', async () => {
      const inputPath = '/tmp/video.mp4';
      const target = { height: 720, width: 1280 };
      const expectedOutputPath = path.resolve(
        'public',
        'tmp',
        'video_resized.mp4',
      );

      mockSuccessfulFfmpegProcess();

      const result = await service.resizeVideo(inputPath, target);

      expect(spawn).toHaveBeenCalled();
      expect(result).toBe(expectedOutputPath);
    });

    it('should handle resize errors', async () => {
      const inputPath = '/tmp/video.mp4';
      const target = { height: 720, width: 1280 };

      mockFailingFfmpegProcess(1);

      await expect(service.resizeVideo(inputPath, target)).rejects.toThrow(
        'ffmpeg exited with code 1',
      );
    });
  });

  describe('addWatermark', () => {
    it('runs ffmpeg with a drawtext filter and returns the output path', async () => {
      mockSuccessfulFfmpegProcess();

      const result = await service.addWatermark('/tmp/output/video.mp4', {
        height: 1080,
        width: 1920,
      });

      expect(spawn).toHaveBeenCalled();
      expect(result).toBe('/tmp/output/video_watermark.mp4');
    });

    it('uses a custom watermark text when provided', async () => {
      mockSuccessfulFfmpegProcess();

      await service.addWatermark(
        '/tmp/output/video.mp4',
        { height: 1080, width: 1920 },
        'MyBrand',
      );

      const args = (spawn as Mock).mock.calls[0][1] as string[];
      expect(args.join(' ')).toContain('MyBrand');
    });

    it('limits the input of every ffmpeg run to the file protocol', async () => {
      mockSuccessfulFfmpegProcess();

      await service.addWatermark('/tmp/output/video.mp4', {
        height: 1080,
        width: 1920,
      });

      const args = (spawn as Mock).mock.calls[0][1] as string[];
      const inputIndex = args.indexOf('-i');
      expect(args.slice(inputIndex - 2, inputIndex)).toEqual([
        '-protocol_whitelist',
        'file',
      ]);
    });
  });

  describe('convertToPortrait', () => {
    it('crops and scales the video to portrait dimensions', async () => {
      mockSuccessfulFfmpegProcess();

      const result = await service.convertToPortrait(
        'videos',
        mockIngredientId,
        'source.mp4',
      );

      expect(result).toContain('portrait.mp4');

      expect(
        ((spawn as Mock).mock.calls[0][1] as string[]).join(' '),
      ).toContain('-c:v libx264 -preset fast');
    });

    it('accepts custom dimensions', async () => {
      mockSuccessfulFfmpegProcess();

      await service.convertToPortrait(
        'videos',
        mockIngredientId,
        'source.mp4',
        {
          height: 1280,
          width: 720,
        },
      );

      const args = (spawn as Mock).mock.calls[0][1] as string[];
      expect(args.join(' ')).toContain('scale=720:1280');
    });
  });

  describe('extractFirstAndLastFrames', () => {
    it('extracts the first and last frame paths', async () => {
      mockSuccessfulFfmpegProcess();

      const result = await service.extractFirstAndLastFrames(
        mockIngredientId,
        'source.mp4',
      );

      expect(result.first).toContain('first.jpg');
      expect(result.last).toContain('last.jpg');
      expect(spawn).toHaveBeenCalledTimes(2);
    });

    it('finishes when ffmpeg writes a long log', async () => {
      await mockChattyFfmpegProcess();

      await expect(
        service.extractFirstAndLastFrames(mockIngredientId, 'source.mp4'),
      ).resolves.toMatchObject({ first: expect.stringContaining('first.jpg') });
    });
  });

  describe('getVideoMetadata', () => {
    it('parses ffprobe JSON output', async () => {
      (execFile as unknown as Mock).mockImplementation(
        (
          _cmd: string,
          _args: string[],
          _options: unknown,
          callback: (error: Error | null, result: unknown) => void,
        ) => {
          callback(null, {
            stderr: '',
            stdout: JSON.stringify({ format: { duration: '10' } }),
          });
        },
      );

      const result = await service.getVideoMetadata('/tmp/video.mp4');

      expect(result).toEqual({ format: { duration: '10' } });
      const args = (execFile as unknown as Mock).mock.calls[0][1] as string[];
      expect(args.slice(0, 2)).toEqual(['-protocol_whitelist', 'file']);
      expect(args.at(-1)).toBe('/tmp/video.mp4');
    });

    it('logs and rethrows when ffprobe fails', async () => {
      (execFile as unknown as Mock).mockImplementation(
        (
          _cmd: string,
          _args: string[],
          _options: unknown,
          callback: (error: Error | null, result: unknown) => void,
        ) => {
          callback(new Error('ffprobe not found'), undefined);
        },
      );

      await expect(service.getVideoMetadata('/tmp/video.mp4')).rejects.toThrow(
        'ffprobe not found',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('extractFrames', () => {
    it('creates the output directory when missing and returns sorted frame paths', async () => {
      (fs.existsSync as Mock).mockReturnValue(false);
      mockSuccessfulFfmpegProcess();
      (fs.readdirSync as Mock).mockReturnValue([
        'frame-0002.jpg',
        'frame-0001.jpg',
        'other.txt',
      ]);

      const result = await service.extractFrames(
        '/tmp/video.mp4',
        '/tmp/frames',
      );

      expect(fs.mkdirSync).toHaveBeenCalledWith('/tmp/frames', {
        recursive: true,
      });
      expect(result).toEqual([
        path.join('/tmp/frames', 'frame-0001.jpg'),
        path.join('/tmp/frames', 'frame-0002.jpg'),
      ]);
    });
  });

  describe('mergeVideos', () => {
    it('writes a concat list file and merges the videos', async () => {
      mockSuccessfulFfmpegProcess();

      const result = await service.mergeVideos(
        ['/tmp/a.mp4', '/tmp/b.mp4'],
        '/tmp/output/merged.mp4',
      );

      expect(fs.writeFileSync).toHaveBeenCalledWith(
        expect.stringContaining('list.txt'),
        expect.stringContaining("file '/tmp/a.mp4'"),
      );
      expect(fs.unlinkSync).toHaveBeenCalled();
      expect(result).toBe('/tmp/output/merged.mp4');
    });

    it('cleans up the list file and rethrows when ffmpeg fails', async () => {
      mockFailingFfmpegProcess(1);

      await expect(
        service.mergeVideos(['/tmp/a.mp4'], '/tmp/output/merged.mp4'),
      ).rejects.toThrow('ffmpeg exited with code 1');
      expect(fs.unlinkSync).toHaveBeenCalled();
    });
  });

  describe('getSortedFiles', () => {
    it('should return sorted files by number', () => {
      const imagesPath = '/tmp/images';
      const extension = 'png';
      const mockFiles = ['image10.png', 'image2.png', 'image1.png', 'test.txt'];

      (fs.readdirSync as Mock).mockReturnValue(mockFiles);

      const result = service.getSortedFiles(imagesPath, extension);

      expect(fs.readdirSync).toHaveBeenCalledWith(imagesPath);
      expect(result).toEqual(['image1.png', 'image2.png', 'image10.png']);
    });

    it('should handle empty directory', () => {
      const imagesPath = '/tmp/images';
      const extension = 'png';

      (fs.readdirSync as Mock).mockReturnValue([]);

      const result = service.getSortedFiles(imagesPath, extension);

      expect(result).toEqual([]);
    });

    it('should handle files without numbers', () => {
      const imagesPath = '/tmp/images';
      const extension = 'png';
      const mockFiles = ['a.png', 'b.png', 'c.png'];

      (fs.readdirSync as Mock).mockReturnValue(mockFiles);

      const result = service.getSortedFiles(imagesPath, extension);

      expect(result).toEqual(['a.png', 'b.png', 'c.png']);
    });
  });

  describe('cleanupTempFiles', () => {
    it('should cleanup temp files when enabled', () => {
      const tempDirs = [
        'clips',
        'image-to-videos',
        'images',
        'musics',
        'slides',
        'voices',
      ];

      (fs.existsSync as Mock).mockReturnValue(true);
      (fs.rmSync as Mock).mockImplementation(() => {
        /* noop */
      });

      service.cleanupTempFiles(mockIngredientId, false);

      tempDirs.forEach((dir) => {
        const dirPath = path.resolve('public', 'tmp', dir, mockIngredientId);
        expect(fs.existsSync).toHaveBeenCalledWith(dirPath);
        expect(fs.rmSync).toHaveBeenCalledWith(dirPath, {
          force: true,
          recursive: true,
        });
      });
    });

    it('also cleans up the output directory when isDeleteOutputEnabled is true', () => {
      const outputDirPath = path.resolve(
        'public',
        'tmp',
        'output',
        mockIngredientId,
      );

      (fs.existsSync as Mock).mockReturnValue(true);
      (fs.rmSync as Mock).mockImplementation(() => {
        /* noop */
      });

      service.cleanupTempFiles(mockIngredientId, true);

      expect(fs.existsSync).toHaveBeenCalledWith(outputDirPath);
      expect(fs.rmSync).toHaveBeenCalledWith(outputDirPath, {
        force: true,
        recursive: true,
      });
    });

    it('should handle cleanup errors gracefully', () => {
      (fs.existsSync as Mock).mockReturnValue(true);
      (fs.rmSync as Mock).mockImplementation(() => {
        throw new Error('Permission denied');
      });

      expect(() => service.cleanupTempFiles(mockIngredientId)).not.toThrow();
      expect(loggerService.error).toHaveBeenCalled();
    });

    it('defaults isDeleteTempFilesEnabled to true', () => {
      expect(service.isDeleteTempFilesEnabled).toBe(true);
    });
  });
});
