import type { ConfigService } from '@files/config/config.service';
import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { UploadService } from '@files/services/upload/upload.service';
import { VideoComposeService } from '@files/services/video-compose/video-compose.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { HttpException } from '@nestjs/common';

const disk = vi.hoisted(() => ({
  downloads: [] as string[],
  files: new Map<string, Buffer>(),
}));
vi.mock('@files/services/audio-overlay/media-download', () => ({
  downloadPublicMedia: async (url: string) => {
    disk.downloads.push(url);
    return Buffer.from(`bytes of ${url}`);
  },
}));
vi.mock('node:fs', () => ({
  existsSync: (file: string) => disk.files.has(file),
  unlinkSync: (file: string) => disk.files.delete(file),
  writeFileSync: (file: string, data: Buffer) => disk.files.set(file, data),
}));

type Call = { args: unknown[]; name: string };

function buildService(options: { isEncoderBroken?: boolean } = {}) {
  const calls: Call[] = [];
  const uploads: { key: string; source: Buffer | undefined }[] = [];
  const render =
    (name: string) =>
    async (...args: unknown[]) => {
      calls.push({ args, name });
      if (options.isEncoderBroken) throw new Error('encoder failed');
      disk.files.set(
        (name === 'stackVideos' ? args[2] : args[1]) as string,
        Buffer.from('composed'),
      );
    };
  const ffmpeg = {
    addTextOverlay: render('addTextOverlay'),
    getTempPath: () => '/tmp/compose',
    probe: async () => ({ format: { duration: '8' } }),
    stackVideos: render('stackVideos'),
  };
  const upload = {
    uploadToS3: async (
      key: string,
      _folder: string,
      file: { path: string },
    ) => {
      uploads.push({ key, source: disk.files.get(file.path) });
      return { publicUrl: 'https://cdn.example.com/out.mp4', s3Key: key };
    },
  };
  const silent = () => undefined;
  const service = new VideoComposeService(
    ffmpeg as unknown as FFmpegService,
    { error: silent, log: silent, warn: silent } as unknown as LoggerService,
    upload as unknown as UploadService,
    undefined as unknown as ConfigService | undefined,
  );
  return { calls, service, uploads };
}

describe('VideoComposeService', () => {
  beforeEach(() => {
    disk.downloads.length = 0;
    disk.files.clear();
  });

  it('stacks two downloaded videos in the order given and uploads the result', async () => {
    const { calls, service, uploads } = buildService();

    const result = await service.splitScreen({
      layout: 'vertical',
      outputKey: 'split/a.mp4',
      urls: ['https://cdn.example.com/a.mp4', 'https://cdn.example.com/b.mp4'],
    });

    expect(disk.downloads).toEqual([
      'https://cdn.example.com/a.mp4',
      'https://cdn.example.com/b.mp4',
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args[3]).toMatchObject({ layout: 'vertical' });
    expect(uploads).toEqual([
      { key: 'split/a.mp4', source: Buffer.from('composed') },
    ]);
    expect(result).toMatchObject({
      duration: 8,
      publicUrl: 'https://cdn.example.com/out.mp4',
      success: true,
    });
  });

  it('refuses a split screen that does not name exactly two videos', async () => {
    const { service } = buildService();

    await expect(
      service.splitScreen({ urls: ['https://cdn.example.com/a.mp4'] }),
    ).rejects.toBeInstanceOf(HttpException);
    await expect(
      service.splitScreen({
        layout: 'diagonal' as never,
        urls: [
          'https://cdn.example.com/a.mp4',
          'https://cdn.example.com/b.mp4',
        ],
      }),
    ).rejects.toBeInstanceOf(HttpException);
    expect(disk.downloads).toEqual([]);
  });

  it('sets the label on one video, trimmed and capped', async () => {
    const { calls, service } = buildService();

    await service.textOverlay({
      fontColor: '#FFFFFF',
      position: 'top',
      text: `  ${'Kling 4.0 '.repeat(20)}  `,
      videoUrl: 'https://cdn.example.com/a.mp4',
    });

    const [, , text, options] = calls[0]?.args ?? [];
    expect(String(text).length).toBeLessThanOrEqual(80);
    expect(String(text).startsWith('Kling 4.0')).toBe(true);
    expect(options).toMatchObject({ fontColor: '#FFFFFF', position: 'top' });
  });

  it('refuses a label without text or with a color that is not a color', async () => {
    const { service } = buildService();

    await expect(
      service.textOverlay({
        text: '  ',
        videoUrl: 'https://cdn.example.com/a.mp4',
      }),
    ).rejects.toBeInstanceOf(HttpException);
    await expect(
      service.textOverlay({
        fontColor: "white:fontsize=500'",
        text: 'Kling',
        videoUrl: 'https://cdn.example.com/a.mp4',
      }),
    ).rejects.toBeInstanceOf(HttpException);
    for (const fontSize of [
      '48,drawtext=textfile=/etc/passwd' as unknown as number,
      4,
      4000,
      12.5,
    ]) {
      await expect(
        service.textOverlay({
          fontSize,
          text: 'Kling',
          videoUrl: 'https://cdn.example.com/a.mp4',
        }),
      ).rejects.toBeInstanceOf(HttpException);
    }
    expect(disk.downloads).toEqual([]);
  });

  it('reports an encoder failure and removes its temp files', async () => {
    const { service } = buildService({ isEncoderBroken: true });

    await expect(
      service.splitScreen({
        urls: [
          'https://cdn.example.com/a.mp4',
          'https://cdn.example.com/b.mp4',
        ],
      }),
    ).rejects.toMatchObject({ message: 'encoder failed' });
    expect(disk.files.size).toBe(0);
  });
});
