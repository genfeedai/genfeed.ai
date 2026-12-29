import { CredentialPlatform } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@files/helpers/utils/security/security.util', () => ({
  SecurityUtil: {
    sanitizeCommandArgs: vi.fn((args: string[]) => args),
    validateFileExists: vi.fn().mockResolvedValue(undefined),
    validateFileExtension: vi.fn(),
    validateFilePath: vi.fn((p: string) => p),
    validateFileSize: vi.fn().mockResolvedValue(undefined),
    validateNumericParam: vi.fn((v: number) => v),
    validateStringParam: vi.fn((v: string) => v),
  },
}));

import { SecurityUtil } from '@files/helpers/utils/security/security.util';
import { FFmpegCoreService } from '@files/services/ffmpeg/services/ffmpeg-core.service';
import { FFmpegTransformService } from '@files/services/ffmpeg/services/ffmpeg-transform.service';
import { Test, TestingModule } from '@nestjs/testing';

describe('FFmpegTransformService', () => {
  let service: FFmpegTransformService;
  let mockCore: {
    executeFFmpeg: ReturnType<typeof vi.fn>;
    ensureOutputDir: ReturnType<typeof vi.fn>;
    cleanupTempFiles: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockCore = {
      cleanupTempFiles: vi.fn().mockResolvedValue(undefined),
      ensureOutputDir: vi.fn().mockResolvedValue(undefined),
      executeFFmpeg: vi.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FFmpegTransformService,
        { provide: FFmpegCoreService, useValue: mockCore },
      ],
    }).compile();

    service = module.get<FFmpegTransformService>(FFmpegTransformService);
  });

  describe('encode preset', () => {
    const [input, output] = ['/in/video.mp4', '/out/video.mp4'];
    const size = { height: 1920, width: 1080 };

    it.each<[string, () => Promise<unknown>]>([
      ['resizeVideo', () => service.resizeVideo(input, output, 1080, 1920)],
      [
        'convertToPortrait',
        () => service.convertToPortrait(input, output, size),
      ],
      ['reverseVideo', () => service.reverseVideo(input, output)],
      ['mirrorVideo', () => service.mirrorVideo(input, output)],
      ['applyPortraitBlur', () => service.applyPortraitBlur(input, output)],
      [
        'createPortraitWithBlur',
        () => service.createPortraitWithBlur(input, output, size),
      ],
    ])('%s encodes with the fast preset', async (_name, run) => {
      await run();
      const [args] = mockCore.executeFFmpeg.mock.calls[0] as [string[]];
      expect(args.join(' ')).toContain('-c:v libx264 -preset fast');
    });
  });

  describe('resizeVideo', () => {
    it('should call core.executeFFmpeg with scale filter args', async () => {
      await service.resizeVideo('/in/video.mp4', '/out/video.mp4', 1920, 1080);

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining([
          '-i',
          '/in/video.mp4',
          '-vf',
          expect.stringContaining('scale=1920:1080'),
          '-y',
          '/out/video.mp4',
        ]),
        undefined,
      );
    });

    it('should pass onProgress callback to executeFFmpeg', async () => {
      const onProgress = vi.fn();
      await service.resizeVideo(
        '/in/video.mp4',
        '/out/video.mp4',
        1280,
        720,
        onProgress,
      );

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.any(Array),
        onProgress,
      );
    });
  });

  describe('scaleVideo', () => {
    it('should call ensureOutputDir before executing', async () => {
      await service.scaleVideo('/in/video.mp4', '/out/scaled.mp4', {
        height: 720,
        width: 1280,
      });

      expect(mockCore.ensureOutputDir).toHaveBeenCalledWith('/out/scaled.mp4');
    });

    it('should use default codec options when not provided', async () => {
      await service.scaleVideo('/in/video.mp4', '/out/scaled.mp4', {
        height: 720,
        width: 1280,
      });

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining([
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '23',
          '-pix_fmt',
          'yuv420p',
        ]),
      );
    });

    it('should use custom codec options when provided', async () => {
      await service.scaleVideo(
        '/in/video.mp4',
        '/out/scaled.mp4',
        { height: 720, width: 1280 },
        { crf: '18', preset: 'slow', videoCodec: 'libx265' },
      );

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining([
          '-c:v',
          'libx265',
          '-preset',
          'slow',
          '-crf',
          '18',
        ]),
      );
    });
  });

  describe('trimVideo', () => {
    it('should call security validation before executing', async () => {
      await service.trimVideo('/in/video.mp4', '/out/trimmed.mp4', 5, 10);

      expect(SecurityUtil.validateFilePath).toHaveBeenCalledWith(
        '/in/video.mp4',
      );
      expect(SecurityUtil.validateFilePath).toHaveBeenCalledWith(
        '/out/trimmed.mp4',
      );
      expect(SecurityUtil.validateFileExtension).toHaveBeenCalled();
      expect(SecurityUtil.validateFileExists).toHaveBeenCalled();
    });

    it('should throw when startTime is negative', async () => {
      await expect(
        service.trimVideo('/in/video.mp4', '/out/trimmed.mp4', -1, 5),
      ).rejects.toThrow('Start time must be non-negative');
    });

    it('should throw when duration is zero or negative', async () => {
      await expect(
        service.trimVideo('/in/video.mp4', '/out/trimmed.mp4', 0, 0),
      ).rejects.toThrow('Duration must be positive');
    });

    it('should accept durations outside the legacy 2-15s trim window', async () => {
      await expect(
        service.trimVideo('/in/video.mp4', '/out/trimmed.mp4', 0, 20),
      ).resolves.toBeUndefined();

      await expect(
        service.trimVideo('/in/video.mp4', '/out/trimmed.mp4', 0, 1),
      ).resolves.toBeUndefined();
    });

    it('should pass valid args to executeFFmpeg', async () => {
      await service.trimVideo('/in/video.mp4', '/out/trimmed.mp4', 10, 5);

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining(['-ss', '10', '-t', '5']),
        undefined,
      );
    });
  });

  describe('trimVideoToDuration', () => {
    it('reports encoding progress to the caller', async () => {
      const progress = { percent: 50 };
      mockCore.executeFFmpeg.mockImplementation(
        async (_args: string[], report?: (value: unknown) => void) =>
          report?.(progress),
      );
      const received: unknown[] = [];

      await service.trimVideoToDuration(
        '/in/video.mp4',
        '/out/clip.mp4',
        15,
        59,
        (value) => received.push(value),
      );

      expect(received).toEqual([progress]);
    });
  });

  describe('compressVideo', () => {
    it('should return output path on success', async () => {
      const result = await service.compressVideo(
        '/in/video.mp4',
        '/out/compressed.mp4',
      );
      expect(result).toBe('/out/compressed.mp4');
    });

    it('should use default compression options', async () => {
      await service.compressVideo('/in/video.mp4', '/out/compressed.mp4');

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining([
          '-c:v',
          'libx264',
          '-preset',
          'medium',
          '-crf',
          '23',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
        ]),
        undefined,
      );
    });

    it('should include video bitrate when specified', async () => {
      await service.compressVideo('/in/video.mp4', '/out/compressed.mp4', {
        videoBitrate: '2M',
      });

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining(['-b:v', '2M']),
        undefined,
      );
    });

    it('should not include -b:v when videoBitrate not set', async () => {
      await service.compressVideo('/in/video.mp4', '/out/compressed.mp4', {});

      const args = mockCore.executeFFmpeg.mock.calls[0][0];
      expect(args).not.toContain('-b:v');
    });
  });

  describe('convertForChannel', () => {
    const readArgs = (): string[] => mockCore.executeFFmpeg.mock.calls[0][0];
    const readOption = (name: string): string | undefined => {
      const args = readArgs();
      return args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
    };

    it('caps the bitrate and only ever scales down', async () => {
      await service.convertForChannel('/in/video.mov', '/out/copy.mp4', {
        audioBitrate: 128_000,
        maxVideoBitrate: 20_000_000,
        maxWidth: 1920,
      });

      expect(readOption('-maxrate')).toBe('20000000');
      expect(readOption('-bufsize')).toBe('10000000');
      expect(readOption('-c:v')).toBe('libx264');
      expect(readOption('-c:a')).toBe('aac');
      expect(readOption('-b:a')).toBe('128000');
      expect(readOption('-vf')).toBe(
        "scale=w='min(iw,1920)':h=ih:force_original_aspect_ratio=decrease:force_divisible_by=2",
      );
    });

    it('encodes progressive square-pixel X copies with closed GOP and AAC LC', async () => {
      await service.convertForChannel('/in/video.mov', '/out/copy.mp4', {
        audioBitrate: 128000,
        platform: CredentialPlatform.TWITTER,
        maxHeight: 1280,
        maxWidth: 1024,
      });
      expect(readOption('-vf')).toContain('yadif=deint=interlaced');
      expect(readOption('-vf')).toContain('setsar=1');
      expect(readOption('-x264-params')).toBe('open-gop=0');
      expect(readOption('-profile:a')).toBe('aac_low');
      expect(readOption('-pix_fmt')).toBe('yuv420p');
      expect(readOption('-ac')).toBe('2');
    });

    it('never trims or crops the content', async () => {
      await service.convertForChannel('/in/video.mov', '/out/copy.mp4', {
        audioBitrate: 128_000,
        maxHeight: 1024,
        maxWidth: 1280,
      });

      expect(readArgs()).not.toContain('-t');
      expect(readArgs()).not.toContain('-ss');
      expect(readOption('-vf')).not.toContain('crop');
      expect(readArgs()).not.toContain('-maxrate');
    });

    it('changes the frame rate only when asked to', async () => {
      await service.convertForChannel('/in/video.mov', '/out/copy.mp4', {
        audioBitrate: 128_000,
        frameRate: 60,
      });

      expect(readOption('-vf')).toContain('fps=60');
    });
  });

  describe('convertToPortrait', () => {
    it('should use default 1080x1920 when dimensions not provided', async () => {
      await service.convertToPortrait('/in/video.mp4', '/out/portrait.mp4');

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining(['-vf', expect.stringContaining('1080:1920')]),
        undefined,
      );
    });

    it('should use custom dimensions when provided', async () => {
      await service.convertToPortrait('/in/video.mp4', '/out/portrait.mp4', {
        height: 2560,
        width: 1440,
      });

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining(['-vf', expect.stringContaining('1440:2560')]),
        undefined,
      );
    });

    it('should include crop filter with conditional expression (standard path)', async () => {
      await service.convertToPortrait('/in/video.mp4', '/out/portrait.mp4');

      const args = mockCore.executeFFmpeg.mock.calls[0][0] as string[];
      const vfIndex = args.indexOf('-vf');
      expect(vfIndex).toBeGreaterThanOrEqual(0);
      const vf = args[vfIndex + 1];
      // Conditional crop handles both landscape and ultra-narrow portrait
      expect(vf).toContain('crop=');
      expect(vf).toContain('if(lte(iw*16,ih*9)');
    });

    it('should include scale filter with force_original_aspect_ratio', async () => {
      await service.convertToPortrait('/in/video.mp4', '/out/portrait.mp4');

      const args = mockCore.executeFFmpeg.mock.calls[0][0] as string[];
      const vfIndex = args.indexOf('-vf');
      const vf = args[vfIndex + 1];
      expect(vf).toContain('force_original_aspect_ratio=decrease');
    });

    it('should include pad filter for letterbox (ultra-narrow path)', async () => {
      await service.convertToPortrait('/in/video.mp4', '/out/portrait.mp4');

      const args = mockCore.executeFFmpeg.mock.calls[0][0] as string[];
      const vfIndex = args.indexOf('-vf');
      const vf = args[vfIndex + 1];
      // pad filter adds black bars when needed (letterbox)
      expect(vf).toContain('pad=1080:1920');
    });

    it('should preserve the complete source frame in the raw-cut safe framing mode', async () => {
      await service.convertToPortrait(
        '/in/video.mp4',
        '/out/portrait.mp4',
        undefined,
        undefined,
        'contain-blur',
      );

      const args = mockCore.executeFFmpeg.mock.calls[0][0] as string[];
      const filter = args[args.indexOf('-filter_complex') + 1];
      expect(filter).toContain('force_original_aspect_ratio=increase');
      expect(filter).toContain('force_original_aspect_ratio=decrease');
      expect(filter).toContain('overlay=(W-w)/2:(H-h)/2');
    });

    it('should blur the raw-cut background at a quarter of the output size', async () => {
      await service.convertToPortrait(
        '/in/video.mp4',
        '/out/portrait.mp4',
        { height: 1920, width: 1080 },
        undefined,
        'contain-blur',
      );

      const args = mockCore.executeFFmpeg.mock.calls[0][0] as string[];
      const background =
        args[args.indexOf('-filter_complex') + 1].split('[bg];')[0];
      const [beforeBlur, afterBlur] = background.split('boxblur=');
      expect(beforeBlur).toContain('crop=270:480');
      expect(beforeBlur).not.toContain('1080');
      expect(afterBlur).toContain('scale=1080:1920');
    });

    it('should pass progress callback to executeFFmpeg', async () => {
      const onProgress = vi.fn();
      await service.convertToPortrait(
        '/in/video.mp4',
        '/out/portrait.mp4',
        undefined,
        onProgress,
      );

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.any(Array),
        onProgress,
      );
    });
  });

  describe('extractFrame', () => {
    it('should call executeFFmpeg with -protocol_whitelist file and -vframes 1 for frame extraction', async () => {
      const result = await service.extractFrame(
        '/in/video.mp4',
        '/out/frame.jpg',
        30,
      );

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith([
        '-protocol_whitelist',
        'file',
        '-ss',
        '30',
        '-i',
        '/in/video.mp4',
        '-vframes',
        '1',
        '-y',
        '/out/frame.jpg',
      ]);
      expect(result).toBe('/out/frame.jpg');
    });
  });

  describe('convertToGif', () => {
    it('should use default width and fps', async () => {
      await service.convertToGif('/in/video.mp4', '/out/video.gif');

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining([
          '-vf',
          expect.stringContaining('fps=10,scale=320'),
          '-c:v',
          'gif',
        ]),
        undefined,
      );
    });

    it('should use custom width and fps when provided', async () => {
      await service.convertToGif('/in/video.mp4', '/out/video.gif', {
        fps: 24,
        width: 640,
      });

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining([
          '-vf',
          expect.stringContaining('fps=24,scale=640'),
        ]),
        undefined,
      );
    });
  });

  describe('reverseVideo', () => {
    it('should call core.executeFFmpeg with a reverse filter', async () => {
      const onProgress = vi.fn();
      await service.reverseVideo('/in/video.mp4', '/out/video.mp4', onProgress);

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining(['-vf', 'reverse', '-af', 'areverse']),
        onProgress,
      );
    });
  });

  describe('mirrorVideo', () => {
    it('should call core.executeFFmpeg with an hflip filter', async () => {
      await service.mirrorVideo('/in/video.mp4', '/out/video.mp4');

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining(['-vf', 'hflip', '-c:a', 'copy']),
        undefined,
      );
    });
  });

  describe('applyPortraitBlur', () => {
    it('should apply a boxblur filter with the default blur amount', async () => {
      await service.applyPortraitBlur('/in/video.mp4', '/out/video.mp4');

      expect(mockCore.ensureOutputDir).toHaveBeenCalledWith('/out/video.mp4');
      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining(['-vf', 'boxblur=50:50']),
      );
    });

    it('should apply a custom blur amount', async () => {
      await service.applyPortraitBlur('/in/video.mp4', '/out/video.mp4', 10);

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining(['-vf', 'boxblur=10:10']),
      );
    });
  });

  describe('createPortraitWithBlur', () => {
    it('should build a blurred-background overlay filter', async () => {
      await service.createPortraitWithBlur('/in/video.mp4', '/out/video.mp4', {
        height: 1920,
        width: 1080,
      });

      expect(mockCore.ensureOutputDir).toHaveBeenCalledWith('/out/video.mp4');
      const args = mockCore.executeFFmpeg.mock.calls[0][0] as string[];
      const filterIdx = args.indexOf('-filter_complex');
      expect(filterIdx).toBeGreaterThan(-1);
      expect(args[filterIdx + 1]).toContain('scale=1080:1920');
      expect(args).toContain('[v]');
    });
  });

  describe('convertVideoToAudio', () => {
    it('should use default codec, bitrate, and format', async () => {
      await service.convertVideoToAudio('/in/video.mp4', '/out/audio.mp3');

      expect(mockCore.ensureOutputDir).toHaveBeenCalledWith('/out/audio.mp3');
      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining([
          '-acodec',
          'libmp3lame',
          '-ab',
          '128k',
          '-f',
          'mp3',
        ]),
      );
    });

    it('should use custom codec, bitrate, and format when provided', async () => {
      await service.convertVideoToAudio('/in/video.mp4', '/out/audio.aac', {
        audioBitrate: '192k',
        audioCodec: 'aac',
        format: 'adts',
      });

      expect(mockCore.executeFFmpeg).toHaveBeenCalledWith(
        expect.arrayContaining(['-acodec', 'aac', '-ab', '192k', '-f', 'adts']),
      );
    });
  });

  describe('videoToGif', () => {
    it('should generate a palette, produce the gif, then clean up the palette file', async () => {
      await service.videoToGif('/in/video.mp4', '/out/video.gif');

      expect(mockCore.ensureOutputDir).toHaveBeenCalledWith('/out/video.gif');
      expect(mockCore.executeFFmpeg).toHaveBeenCalledTimes(2);

      const paletteArgs = mockCore.executeFFmpeg.mock.calls[0][0] as string[];
      expect(paletteArgs).toContain('/out/video.gif.palette.png');

      const gifArgs = mockCore.executeFFmpeg.mock.calls[1][0] as string[];
      expect(gifArgs).toContain('-lavfi');
      expect(gifArgs).toContain('/out/video.gif');

      expect(mockCore.cleanupTempFiles).toHaveBeenCalledWith(
        '/out/video.gif.palette.png',
      );
    });

    it('should include startTime and duration trims when provided', async () => {
      await service.videoToGif('/in/video.mp4', '/out/video.gif', {
        duration: '3',
        startTime: '1',
      });

      const paletteArgs = mockCore.executeFFmpeg.mock.calls[0][0] as string[];
      expect(paletteArgs).toEqual(
        expect.arrayContaining(['-ss', '1', '-t', '3']),
      );

      const gifArgs = mockCore.executeFFmpeg.mock.calls[1][0] as string[];
      expect(gifArgs).toEqual(expect.arrayContaining(['-ss', '1', '-t', '3']));
    });

    it('should use custom width and fps', async () => {
      await service.videoToGif('/in/video.mp4', '/out/video.gif', {
        fps: 20,
        width: 720,
      });

      const paletteArgs = mockCore.executeFFmpeg.mock.calls[0][0] as string[];
      const filterArg = paletteArgs.find((a) => a.includes('palettegen')) ?? '';
      expect(filterArg).toContain('fps=20,scale=720');
    });
  });
});
