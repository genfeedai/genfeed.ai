import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { LabelLockService } from '@files/services/label-lock/label-lock.service';
import type { OrbitBlockoutService } from '@files/services/orbit-blockout/orbit-blockout.service';
import type { UploadService } from '@files/services/upload/upload.service';
import { VideoComposeService } from '@files/services/video-compose/video-compose.service';
import { createMockLogger } from '@libs/logger/logger.mock';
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
    trimVideoToDuration: render('trimVideoToDuration'),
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
  const labelLock = {
    composite: async (request: Record<string, string>) => {
      calls.push({
        args: [request, disk.files.get(request.labelPath as string)],
        name: 'labelLock',
      });
      if (options.isEncoderBroken) throw new Error('encoder failed');
      disk.files.set(request.outputPath as string, Buffer.from('labelled'));
    },
  };
  const orbitBlockout = {
    render: async (scene: unknown, outputPath: string) => {
      calls.push({ args: [scene], name: 'orbitBlockout' });
      disk.files.set(outputPath, Buffer.from('blockout'));
    },
  };
  const silent = () => undefined;
  const service = new VideoComposeService(
    ffmpeg as unknown as FFmpegService,
    createMockLogger({ error: silent, log: silent, warn: silent }),
    upload as unknown as UploadService,
    labelLock as unknown as LabelLockService,
    orbitBlockout as unknown as OrbitBlockoutService,
    undefined,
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

  it('keeps a video from the start time to its end', async () => {
    const { calls, service } = buildService();

    await service.trimVideo({
      startTime: 5,
      videoUrl: 'https://cdn.example.com/a.mp4',
    });

    // The probed clip is 8 seconds long.
    expect(calls[0]?.args.slice(2)).toEqual([3, 5]);
  });

  it('refuses a trim that leaves nothing of the video', async () => {
    const { calls, service } = buildService();
    const videoUrl = 'https://cdn.example.com/a.mp4';

    await expect(
      service.trimVideo({ endTime: 2, startTime: 5, videoUrl }),
    ).rejects.toBeInstanceOf(HttpException);
    await expect(service.trimVideo({ startTime: 8, videoUrl })).rejects.toThrow(
      'nothing is left',
    );
    expect(calls).toEqual([]);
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

  it('paints the label over the marker from the downloaded clip, label and marker', async () => {
    const { calls, service, uploads } = buildService();

    const result = await service.labelComposite({
      labelUrl: 'https://cdn.example.com/label.png',
      markerUrl: 'https://cdn.example.com/marker.png',
      outputKey: 'label/a.mp4',
      shape: 'can',
      videoUrl: 'https://cdn.example.com/clip.mp4',
    });

    expect(disk.downloads).toEqual([
      'https://cdn.example.com/clip.mp4',
      'https://cdn.example.com/label.png',
      'https://cdn.example.com/marker.png',
    ]);
    const request = calls[0]?.args[0] as Record<string, string>;
    expect(request.shape).toBe('can');
    expect(request.videoPath).toMatch(/\/input0_.*\.mp4$/);
    expect(request.labelPath).toMatch(/\/input1_.*\.png$/);
    expect(request.markerPath).toMatch(/\/input2_.*\.png$/);
    expect(calls[0]?.args[1]).toEqual(
      Buffer.from('bytes of https://cdn.example.com/label.png'),
    );
    expect(uploads).toEqual([
      { key: 'label/a.mp4', source: Buffer.from('labelled') },
    ]);
    expect(result).toMatchObject({ duration: 8, success: true });
    expect(disk.files.size).toBe(0);
  });

  it('refuses a label composite without its three files or with an unknown shape', async () => {
    const { service } = buildService();

    await expect(
      service.labelComposite({
        labelUrl: '',
        markerUrl: 'https://cdn.example.com/marker.png',
        shape: 'box',
        videoUrl: 'https://cdn.example.com/clip.mp4',
      }),
    ).rejects.toBeInstanceOf(HttpException);
    await expect(
      service.labelComposite({
        labelUrl: 'https://cdn.example.com/label.png',
        markerUrl: 'https://cdn.example.com/marker.png',
        shape: 'bottle' as never,
        videoUrl: 'https://cdn.example.com/clip.mp4',
      }),
    ).rejects.toBeInstanceOf(HttpException);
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

  const blockout = {
    characters: 2,
    durationSeconds: 8,
    height: 1280,
    move: 'snap' as const,
    outputKey: 'out-1.mp4',
    width: 720,
  };

  it('draws a blockout without downloading anything and uploads it', async () => {
    const { calls, service, uploads } = buildService();

    await expect(service.orbitBlockout(blockout)).resolves.toMatchObject({
      duration: 8,
      s3Key: 'out-1.mp4',
    });
    const { outputKey: _outputKey, ...scene } = blockout;
    expect(calls).toEqual([{ args: [scene], name: 'orbitBlockout' }]);
    expect(uploads).toEqual([
      { key: 'out-1.mp4', source: Buffer.from('blockout') },
    ]);
    expect(disk.downloads).toEqual([]);
    expect(disk.files.size).toBe(0);
  });

  it.each([
    { characters: 0 },
    { characters: 4 },
    { characters: 1.5 },
    { durationSeconds: 3 },
    { durationSeconds: 16 },
    { move: 'spin' as never },
    { width: 721 },
    { height: 8000 },
  ])('refuses a blockout with %o', async (change) => {
    const { calls, service } = buildService();

    await expect(
      service.orbitBlockout({ ...blockout, ...change }),
    ).rejects.toThrow(HttpException);
    expect(calls).toEqual([]);
  });
});
