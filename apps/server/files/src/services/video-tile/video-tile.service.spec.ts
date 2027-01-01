import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { S3Service } from '@files/services/s3/s3.service';
import { VideoTileService } from '@files/services/video-tile/video-tile.service';
import type { StorageProvider } from '@genfeedai/storage';

const SOURCE = 'ingredients/videos/clip.mp4';
const TILE = 'public/media/org-1/public-tile/abc123.mp4';
const hasFfmpeg = ['ffmpeg', 'ffprobe'].every(
  (binary) => spawnSync(binary, ['-version']).status === 0,
);

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'video-tile-spec-'));
});
afterEach(() => rmSync(directory, { force: true, recursive: true }));

function probe(file: string) {
  return JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_streams',
      '-show_format',
      '-of',
      'json',
      file,
    ]).toString(),
  );
}

/** The service on the real encoder; only the storage is a stand-in. */
function setup(
  overrides: { code?: number; duration?: number; original?: string } = {},
) {
  const stored: { file: string; key: string; type?: string }[] = [];
  const service = new VideoTileService(
    {
      uploadFromFile: async (
        key: string,
        file: string,
        _root: string,
        type?: string,
      ) => {
        const kept = path.join(directory, `stored-${stored.length}.mp4`);
        copyFileSync(file, kept);
        stored.push({ file: kept, key, type });
        return key;
      },
    } as unknown as StorageProvider,
    {
      executeFFmpegCapture: async (args: string[]) => ({
        code: overrides.code ?? spawnSync('ffmpeg', args).status,
      }),
      getVideoMetadata: async (file: string) =>
        overrides.duration === undefined
          ? probe(file)
          : { format: { duration: overrides.duration } },
    } as unknown as FFmpegService,
    {
      downloadFromUrl: async (_url: string, target: string) => {
        if (overrides.original) copyFileSync(overrides.original, target);
      },
      getPresignedDownloadUrlForStoredKey: async (key: string) =>
        `https://storage.example/${key}`,
    } as unknown as S3Service,
  );
  return { service, stored };
}

function makeClip(size: string): string {
  const file = path.join(directory, 'original.mp4');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${size}:rate=30:duration=1`,
    '-f',
    'lavfi',
    '-i',
    'sine=duration=1',
    '-c:v',
    'libx264',
    '-crf',
    '10',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    file,
  ]);
  return file;
}

describe('VideoTileService', () => {
  it.runIf(hasFfmpeg).each([
    ['a tall clip', '1080x1920', 720, 1280],
    ['a wide clip', '1920x1080', 1280, 720],
    ['a clip that is already small', '360x640', 360, 640],
  ])(
    'shrinks %s, with its sound, and never enlarges',
    async (_case, size, width, height) => {
      const original = makeClip(size);
      const { service, stored } = setup({ original });

      const result = await service.render({
        destinationKey: TILE,
        sourceKey: SOURCE,
      });

      expect(stored).toMatchObject([{ key: TILE, type: 'video/mp4' }]);
      const { streams } = probe(stored[0].file);
      expect(streams).toMatchObject([
        { codec_name: 'h264', height, width },
        { codec_name: 'aac' },
      ]);
      expect(result).toEqual({
        size: statSync(stored[0].file).size,
        storageKey: TILE,
      });
      expect(result.size).toBeLessThan(statSync(original).size);
    },
  );

  it.each([
    ['an original', SOURCE],
    ['a full public copy', 'public/media/org-1/public-share/abc123.mp4'],
    ['a path outside', 'public/media/org-1/public-tile/../abc.mp4'],
  ])('refuses to write over %s', async (_case, destinationKey) => {
    const { service, stored } = setup();

    await expect(
      service.render({ destinationKey, sourceKey: SOURCE }),
    ).rejects.toThrow('not a tile copy');
    expect(stored).toEqual([]);
  });

  it('stores nothing for a long video or a failed encode', async () => {
    const long = setup({ duration: 181 });
    await expect(
      long.service.render({ destinationKey: TILE, sourceKey: SOURCE }),
    ).rejects.toThrow('too long');
    const failed = setup({ code: 1, duration: 5 });
    await expect(
      failed.service.render({ destinationKey: TILE, sourceKey: SOURCE }),
    ).rejects.toThrow('could not be encoded');

    expect([...long.stored, ...failed.stored]).toEqual([]);
  });
});
