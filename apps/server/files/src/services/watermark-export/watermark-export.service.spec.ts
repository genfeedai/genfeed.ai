import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { S3Service } from '@files/services/s3/s3.service';
import { WatermarkExportService } from '@files/services/watermark-export/watermark-export.service';
import type { FFprobeData } from '@files/shared/interfaces/ffmpeg.interfaces';
import type { IWatermarkExportRequest } from '@genfeedai/contracts/interfaces';
import type { StorageProvider } from '@genfeedai/storage';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import sharp from 'sharp';

const deployment = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isCloudDeployment: () => deployment.cloud,
}));

import { beforeEach, describe, expect, it, vi } from 'vitest';

// `ffmpeg-static`/`ffprobe-static` publish a binary path from their package
// even when their postinstall never ran (Bun only runs postinstalls for
// packages listed in the root `trustedDependencies`, which CI does not grant
// to these). Resolve a real, on-disk encoder: the vendored static binary
// when it was actually downloaded, else whatever `ffmpeg`/`ffprobe` the host
// has on PATH (GitHub's ubuntu runners ship both). When neither exists the
// real-render assertions below are skipped rather than failing on ENOENT.
function resolveOnPath(binary: string): string | undefined {
  try {
    execFileSync(binary, ['-version'], { stdio: 'ignore', timeout: 5_000 });
    return binary;
  } catch {
    return undefined;
  }
}

const resolvedFfmpegBinary =
  (ffmpegPath && existsSync(ffmpegPath)
    ? resolveOnPath(ffmpegPath)
    : undefined) ?? resolveOnPath('ffmpeg');
const resolvedFfprobeBinary =
  (ffprobeStatic.path && existsSync(ffprobeStatic.path)
    ? resolveOnPath(ffprobeStatic.path)
    : undefined) ?? resolveOnPath('ffprobe');

const original = () =>
  sharp({
    create: { width: 400, height: 300, channels: 4, background: '#000000' },
  })
    .png()
    .toBuffer();
const request: IWatermarkExportRequest = {
  category: 'images',
  storageKey: 'ingredients/image/source.png',
  layers: [
    { text: '<Client & preview>', opacity: 0.5, position: 'bottom-right' },
  ],
};

function setup() {
  let exported: Buffer | undefined;
  const storage: StorageProvider = {
    download: vi.fn(async (_key, target) => {
      await writeFile(target, await original());
    }),
    uploadFromFile: vi.fn(async (key, target) => {
      exported = await sharp(target).png().toBuffer();
      return key;
    }),
    upload: vi.fn(),
    delete: vi.fn(),
    list: vi.fn(),
    listObjects: vi.fn(),
    exists: vi.fn(async (key) => key.startsWith('logos/')),
    getUrl: vi.fn((key) => `https://cdn.example/${key}`),
  };
  const ffmpeg = { getVideoMetadata: vi.fn(), executeFFmpegCapture: vi.fn() };
  const s3 = {
    getPresignedDownloadUrlForStoredKey: vi
      .fn()
      .mockResolvedValue('https://s3.test/fresh-grant'),
    downloadFromUrl: vi.fn(async (_url: string, target: string) => {
      await writeFile(target, await original());
    }),
  };
  const service = new WatermarkExportService(
    storage,
    ffmpeg as unknown as FFmpegService,
    s3 as unknown as S3Service,
  );
  return { service, storage, ffmpeg, s3, getExported: () => exported };
}

describe('WatermarkExportService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deployment.cloud = false;
  });

  it('preserves canonical S3 reserved bytes when preparing a protected preview', async () => {
    const { service, s3 } = setup();
    deployment.cloud = true;
    const key = 'ingredients/images/ space ?#%2F.png ';
    await service.render({ ...request, storageKey: key });
    expect(s3.getPresignedDownloadUrlForStoredKey).toHaveBeenCalledWith(
      key,
      300,
    );
    expect(s3.downloadFromUrl).toHaveBeenCalledWith(
      'https://s3.test/fresh-grant',
      expect.any(String),
      1024 * 1024 * 1024,
    );
  });

  it('preserves a canonical reserved-byte brand logo without generic path decoding', async () => {
    const { service, s3, storage } = setup();
    deployment.cloud = true;
    const logoStorageKey = 'logos/brand%2F?#.png';
    await service.render({
      ...request,
      layers: [{ logoStorageKey, position: 'bottom-right', opacity: 0.5 }],
    });
    expect(s3.getPresignedDownloadUrlForStoredKey).toHaveBeenCalledWith(
      logoStorageKey,
      300,
    );
    expect(storage.exists).not.toHaveBeenCalledWith(logoStorageKey);
  });

  it('renders a separate image with escaped text and leaves source storage untouched', async () => {
    const { service, storage, getExported } = setup();
    const result = await service.render(request);
    expect(result.storageKey).toMatch(/^exports\/watermarked\/.+\.png$/);
    expect(result.storageKey).not.toBe(request.storageKey);
    expect(result.url).toBe(`https://cdn.example/${result.storageKey}`);
    expect(storage.getUrl).toHaveBeenCalledWith(result.storageKey);
    expect(storage.delete).not.toHaveBeenCalled();
    expect(storage.upload).not.toHaveBeenCalled();
    const rendered = await sharp(getExported()).raw().toBuffer();
    const source = await sharp(await original())
      .raw()
      .toBuffer();
    expect(rendered.equals(source)).toBe(false);
    expect(
      rendered
        .subarray(0, 400 * 200 * 4)
        .equals(source.subarray(0, 400 * 200 * 4)),
    ).toBe(true);
  });

  it.each([
    { ...request, storageKey: '../secret' },
    { ...request, layers: [] },
    {
      ...request,
      layers: [{ text: 'preview', position: 'bottom-right', opacity: 0 }],
    },
    {
      ...request,
      layers: [
        { text: 'preview', position: 'bottom-right', opacity: Number.NaN },
      ],
    },
    {
      ...request,
      layers: [
        { logoStorageKey: '../secret', position: 'bottom-right', opacity: 0.5 },
      ],
    },
  ])('rejects invalid inputs before storage access', async (invalidRequest) => {
    const { service, storage } = setup();
    await expect(
      service.render(invalidRequest as IWatermarkExportRequest),
    ).rejects.toThrow();
    expect(storage.download).not.toHaveBeenCalled();
  });

  it('renders a tenant-resolved raster logo with opacity', async () => {
    const { service, storage, getExported } = setup();
    vi.mocked(storage.download).mockImplementation(async (key, target) => {
      const buffer =
        key === 'logos/brand.png'
          ? await sharp({
              create: {
                width: 100,
                height: 50,
                channels: 4,
                background: '#ffffff',
              },
            })
              .png()
              .toBuffer()
          : await original();
      await writeFile(target, buffer);
    });
    await service.render({
      ...request,
      layers: [
        {
          logoStorageKey: 'logos/brand.png',
          opacity: 0.5,
          position: 'top-left',
        },
      ],
    });
    const { data, info } = await sharp(getExported())
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[(15 * info.width + 45) * info.channels]).toBeGreaterThan(120);
    expect(data[(15 * info.width + 45) * info.channels]).toBeLessThan(140);
  });

  it('lays a layer over an image the caller holds, at the same size and insets as an export', async () => {
    const { service, storage } = setup();
    vi.mocked(storage.download).mockImplementation(async (_key, target) => {
      await writeFile(
        target,
        await sharp({
          create: {
            width: 100,
            height: 100,
            channels: 4,
            background: '#ffffff',
          },
        })
          .png()
          .toBuffer(),
      );
    });

    const result = await service.applyToImage(await original(), [
      {
        insetXRatio: 0.1,
        insetYRatio: 0.2,
        logoStorageKey: 'logos/brand.png',
        opacity: 1,
        position: 'top-right',
        sizeRatio: 0.1,
      },
    ]);

    const { data, info } = await sharp(result)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const red = (x: number, y: number) =>
      data[(y * info.width + x) * info.channels];
    expect([info.width, info.height]).toEqual([400, 300]);
    expect(red(340, 100)).toBe(255);
    expect(red(318, 100)).toBe(0);
    expect(red(340, 121)).toBe(0);
    // Nothing is stored: the caller keeps the bytes.
    expect(storage.uploadFromFile).not.toHaveBeenCalled();
  });

  it('refuses a layer outside the allowed size when laying it over an image', async () => {
    const { service } = setup();

    await expect(
      service.applyToImage(await original(), [
        {
          logoStorageKey: 'logos/brand.png',
          opacity: 1,
          position: 'top-right',
          sizeRatio: 0.9,
        },
      ]),
    ).rejects.toThrow('Invalid watermark size');
  });

  it('places a logo at the brand size and insets, in ratios of the canvas width', async () => {
    const { service, storage, getExported } = setup();
    vi.mocked(storage.download).mockImplementation(async (key, target) => {
      await writeFile(
        target,
        key === 'logos/brand.png'
          ? await sharp({
              create: {
                width: 100,
                height: 100,
                channels: 4,
                background: '#ffffff',
              },
            })
              .png()
              .toBuffer()
          : await original(),
      );
    });
    await service.render({
      ...request,
      layers: [
        {
          insetXRatio: 0.1,
          insetYRatio: 0.2,
          logoStorageKey: 'logos/brand.png',
          opacity: 1,
          position: 'top-right',
          sizeRatio: 0.1,
        },
      ],
    });
    const { data, info } = await sharp(getExported())
      .raw()
      .toBuffer({ resolveWithObject: true });
    const red = (x: number, y: number) =>
      data[(y * info.width + x) * info.channels];
    // 400 px wide: the mark is 40 px wide, 40 px from the right edge and 80 px
    // from the top, so it covers x 320..359 and y 80..119.
    expect(red(340, 100)).toBe(255);
    expect(red(318, 100)).toBe(0);
    expect(red(361, 100)).toBe(0);
    expect(red(340, 78)).toBe(0);
    expect(red(340, 121)).toBe(0);
  });

  it('rejects a watermark size outside the allowed range', async () => {
    const { service } = setup();
    await expect(
      service.render({
        ...request,
        layers: [{ ...request.layers[0], sizeRatio: 0.9 }],
      }),
    ).rejects.toThrow('Invalid watermark size');
  });

  it('fails a broken video render without publishing a derivative', async () => {
    const { service, storage, ffmpeg } = setup();
    ffmpeg.getVideoMetadata.mockResolvedValue({
      streams: [{ codec_type: 'video', width: 400, height: 300 }],
    });
    ffmpeg.executeFFmpegCapture.mockResolvedValue({
      code: 1,
      stderr: 'failed',
      stdout: '',
    });
    await expect(
      service.render({ ...request, category: 'videos' }),
    ).rejects.toThrow('rendering failed');
    expect(storage.uploadFromFile).not.toHaveBeenCalled();
    const args = ffmpeg.executeFFmpegCapture.mock.calls[0]?.[0] as string[];
    expect(args).toContain('0:a?');
    expect(args).toContain('libx264');
  });

  it('reports an ffmpeg signal exit as a likely out-of-memory kill', async () => {
    const { service, storage, ffmpeg } = setup();
    ffmpeg.getVideoMetadata.mockResolvedValue({
      streams: [{ codec_type: 'video', width: 400, height: 300 }],
    });
    ffmpeg.executeFFmpegCapture.mockResolvedValue({
      code: null,
      stderr: '',
      stdout: '',
    });
    await expect(
      service.render({ ...request, category: 'videos' }),
    ).rejects.toThrow('likely out of memory');
    expect(storage.uploadFromFile).not.toHaveBeenCalled();
  });

  it('rejects a video the files task cannot encode before ffmpeg runs', async () => {
    const { service, ffmpeg } = setup();
    ffmpeg.getVideoMetadata.mockResolvedValue({
      streams: [{ codec_type: 'video', width: 3840, height: 2160 }],
    });
    await expect(
      service.render({ ...request, category: 'videos' }),
    ).rejects.toThrow('Video resolution exceeds the export limit');
    expect(ffmpeg.executeFFmpegCapture).not.toHaveBeenCalled();
  });

  it('caps a video download well below the image limit', async () => {
    const { service, s3, ffmpeg } = setup();
    deployment.cloud = true;
    ffmpeg.getVideoMetadata.mockResolvedValue({
      streams: [{ codec_type: 'video', width: 400, height: 300 }],
    });
    ffmpeg.executeFFmpegCapture.mockResolvedValue({
      code: 1,
      stderr: 'failed',
      stdout: '',
    });
    await expect(
      service.render({
        ...request,
        category: 'videos',
        storageKey: 'ingredients/videos/source.mp4',
      }),
    ).rejects.toThrow('rendering failed');
    expect(s3.downloadFromUrl).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      512 * 1024 * 1024,
    );
  });
  it.skipIf(!resolvedFfmpegBinary || !resolvedFfprobeBinary)(
    'renders a real MP4 while retaining duration and audio',
    async () => {
      const binary = resolvedFfmpegBinary as string;
      const probeBinary = resolvedFfprobeBinary as string;
      const execute = promisify(execFile);
      await mkdir(FILES_TMP_ROOT, { recursive: true });
      const fixtureRoot = await mkdtemp(
        path.join(FILES_TMP_ROOT, 'watermark-fixture-'),
      );
      try {
        const input = path.join(fixtureRoot, 'source.mp4');
        await execute(binary, [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=400x300:d=0.5',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=0.5',
          '-c:v',
          'libx264',
          '-c:a',
          'aac',
          '-shortest',
          '-y',
          input,
        ]);
        const { storage, ffmpeg } = setup();
        vi.mocked(storage.download).mockImplementation(async (_key, target) => {
          await writeFile(target, await readFile(input));
        });
        const output = path.join(fixtureRoot, 'rendered.mp4');
        vi.mocked(storage.uploadFromFile).mockImplementation(
          async (key, target) => {
            await writeFile(output, await readFile(target));
            return key;
          },
        );
        ffmpeg.getVideoMetadata.mockResolvedValue({
          streams: [{ codec_type: 'video', width: 400, height: 300 }],
        });
        ffmpeg.executeFFmpegCapture.mockImplementation(
          async (args: string[]) => {
            const result = await execute(binary, args);
            return { ...result, code: 0 };
          },
        );
        const s3 = {
          getPresignedDownloadUrlForStoredKey: vi
            .fn()
            .mockResolvedValue('https://s3.test/fresh-grant'),
          downloadFromUrl: vi.fn(async (_url: string, target: string) => {
            await writeFile(target, await original());
          }),
        };
        const service = new WatermarkExportService(
          storage,
          ffmpeg as unknown as FFmpegService,
          s3 as unknown as S3Service,
        );
        await service.render({ ...request, category: 'videos' });
        const probe = await execute(probeBinary, [
          '-v',
          'quiet',
          '-show_streams',
          '-show_format',
          '-of',
          'json',
          output,
        ]);
        const metadata = JSON.parse(probe.stdout) as FFprobeData;
        expect(
          metadata.streams.some((stream) => stream.codec_type === 'audio'),
        ).toBe(true);
        expect(Number(metadata.format.duration)).toBeGreaterThanOrEqual(0.5);
        expect(Number(metadata.format.duration)).toBeLessThan(0.7);
        const frame = path.join(fixtureRoot, 'frame.png');
        await execute(binary, [
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          output,
          '-frames:v',
          '1',
          '-y',
          frame,
        ]);
        const pixels = await sharp(frame).removeAlpha().raw().toBuffer();
        expect(pixels.some((value) => value > 50)).toBe(true);
      } finally {
        await rm(fixtureRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );
  it('stores the copy under its cache key and serves it later without downloading the source', async () => {
    const cacheKey = 'a'.repeat(64);
    const { service, storage } = setup();
    const stored = new Set<string>();
    vi.mocked(storage.uploadFromFile).mockImplementation(async (key) => {
      stored.add(key);
      return key;
    });
    vi.mocked(storage.exists).mockImplementation(async (key) =>
      stored.has(key),
    );

    const first = await service.render({ ...request, cacheKey });
    expect(first.storageKey).toMatch(
      /^exports\/watermarked\/[a-f0-9]{64}\.png$/,
    );
    expect(storage.download).toHaveBeenCalledTimes(1);

    vi.mocked(storage.download).mockClear();
    vi.mocked(storage.uploadFromFile).mockClear();
    const second = await service.render({ ...request, cacheKey });
    expect(second).toEqual(first);
    expect(storage.download).not.toHaveBeenCalled();
    expect(storage.uploadFromFile).not.toHaveBeenCalled();

    const other = await service.render({
      ...request,
      cacheKey: 'b'.repeat(64),
    });
    expect(other.storageKey).not.toBe(first.storageKey);
  });

  it('rejects a malformed cache key before touching storage', async () => {
    const { service, storage } = setup();
    await expect(
      service.render({ ...request, cacheKey: '../escape' }),
    ).rejects.toThrow('Invalid export cache key');
    expect(storage.exists).not.toHaveBeenCalled();
  });

  it('reuses the rendered content without overwriting an original', async () => {
    const { service, storage } = setup();
    const first = await service.render(request);
    vi.mocked(storage.exists).mockImplementation(
      async (key) => key === first.storageKey,
    );
    const cached = await service.render(request);
    expect(cached).toEqual(first);
    expect(storage.uploadFromFile).toHaveBeenCalledTimes(1);
    const changed = await service.render({
      ...request,
      layers: [
        { text: 'Different client', opacity: 0.5, position: 'bottom-right' },
      ],
    });
    expect(changed.storageKey).not.toBe(first.storageKey);
    expect(storage.uploadFromFile).toHaveBeenCalledTimes(2);
  });

  it('limits concurrent rendering and releases capacity on failure', async () => {
    const { service, storage } = setup();
    vi.mocked(storage.download).mockRejectedValue(
      new Error('Storage unavailable'),
    );
    const first = service.render(request);
    const second = service.render(request);
    await expect(service.render(request)).rejects.toMatchObject({
      status: 429,
    });
    await Promise.allSettled([first, second]);
    vi.mocked(storage.download).mockImplementation(async (_key, target) => {
      await writeFile(target, await original());
    });
    await expect(service.render(request)).resolves.toHaveProperty('url');
  });

  describe('brand layer on a still', () => {
    const solid = (background: string, width: number, height: number) =>
      sharp({ create: { width, height, channels: 4, background } })
        .png()
        .toBuffer();
    /** A picture that is black on top and white at the bottom. */
    const halves = async () =>
      sharp(await solid('#000000', 400, 300))
        .composite([
          { input: await solid('#ffffff', 400, 150), left: 0, top: 150 },
        ])
        .png()
        .toBuffer();

    async function renderLogo(position: 'top-right' | 'bottom-right') {
      const harness = setup();
      vi.mocked(harness.storage.download).mockImplementation(
        async (key, target) => {
          const file =
            key === 'logos/on-dark'
              ? await solid('#00ff00', 40, 40)
              : key === 'logos/on-light'
                ? await solid('#ff0000', 40, 40)
                : await halves();
          await writeFile(target, file);
        },
      );
      await harness.service.render({
        category: 'images',
        layers: [
          {
            lightLogoStorageKey: 'logos/on-light',
            logoStorageKey: 'logos/on-dark',
            opacity: 1,
            position,
            sizeRatio: 0.1,
          },
        ],
        storageKey: request.storageKey,
      });
      const { data, info } = await sharp(harness.getExported())
        .raw()
        .toBuffer({ resolveWithObject: true });
      // 400px wide: a 40px mark, 8px in from the corner.
      const x = 400 - 8 - 20;
      const y = position === 'top-right' ? 8 + 20 : 300 - 8 - 20;
      const offset = (y * info.width + x) * info.channels;
      return [...data.subarray(offset, offset + 3)];
    }

    it('keeps the default logo file where the picture is dark', async () => {
      expect(await renderLogo('top-right')).toEqual([0, 255, 0]);
    });

    it('uses the logo drawn for light backgrounds where the picture is light', async () => {
      expect(await renderLogo('bottom-right')).toEqual([255, 0, 0]);
    });

    it.each([
      ['calm', 24],
      ['bottom', 276],
    ] as const)(
      'moves a mark off the edge a %s title sits on',
      async (placement, titleEdgeY) => {
        const { getExported, service, storage } = setup();
        vi.mocked(storage.download).mockImplementation(async (key, target) => {
          await writeFile(
            target,
            key === 'logos/mark'
              ? await solid('#00ff00', 40, 40)
              : await solid('#202020', 400, 300),
          );
        });
        await service.render({
          category: 'images',
          layers: [
            {
              logoStorageKey: 'logos/mark',
              opacity: 1,
              position: placement === 'calm' ? 'top-right' : 'bottom-right',
              sizeRatio: 0.1,
            },
          ],
          storageKey: request.storageKey,
          title: { style: { placement }, text: 'Ship it' },
        });
        const { data, info } = await sharp(getExported())
          .raw()
          .toBuffer({ resolveWithObject: true });
        const isMarkAt = (y: number) => {
          const offset = (y * info.width + 372) * info.channels;
          return (data[offset + 1] ?? 0) > 240 && (data[offset] ?? 255) < 10;
        };
        expect(isMarkAt(titleEdgeY)).toBe(false);
        expect(isMarkAt(300 - titleEdgeY)).toBe(true);
      },
    );

    it('lays an exact title over a still with no other layer', async () => {
      const { getExported, service } = setup();
      const plain = await original();
      const result = await service.render({
        category: 'images',
        layers: [],
        storageKey: request.storageKey,
        title: { style: { color: '#FFFFFF' }, text: 'Ship it' },
      });
      const exported = getExported();
      expect(await sharp(exported).metadata()).toMatchObject({
        height: 300,
        width: 400,
      });
      const bright = (await sharp(exported).greyscale().raw().toBuffer()).some(
        (value) => value > 200,
      );
      expect(bright).toBe(true);
      expect(
        (await sharp(plain).greyscale().raw().toBuffer()).some(
          (value) => value > 200,
        ),
      ).toBe(false);
      const other = await service.render({
        category: 'images',
        layers: [],
        storageKey: request.storageKey,
        title: { text: 'Ship it today' },
      });
      expect(other.storageKey).not.toBe(result.storageKey);
    });

    it.each([
      [{ layers: [] }, 'one or two watermark layers'],
      [{ layers: [], title: { text: '   ' } }, 'A title must contain'],
      [{ layers: [], title: { text: 'a\nb' } }, 'A title must contain'],
      [{ layers: [], title: { text: 'a'.repeat(121) } }, 'A title must'],
      [
        { category: 'videos' as const, layers: [], title: { text: 'Hi' } },
        'only be laid over an image',
      ],
    ])('rejects an unusable title request %#', async (change, message) => {
      const { service, storage } = setup();
      await expect(service.render({ ...request, ...change })).rejects.toThrow(
        message,
      );
      expect(storage.download).not.toHaveBeenCalled();
    });
  });
});
