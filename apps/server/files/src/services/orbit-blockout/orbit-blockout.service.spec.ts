import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { OrbitBlockoutService } from '@files/services/orbit-blockout/orbit-blockout.service';
import sharp from 'sharp';

const SCENE = {
  characters: 2,
  durationSeconds: 1,
  height: 128,
  move: 'snap',
  width: 72,
} as const;

describe('OrbitBlockoutService', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'orbit-blockout-'));
  });
  afterEach(() => rm(dir, { force: true, recursive: true }));

  const serviceWith = (
    encodeFrames: (
      pattern: string,
      fps: number,
      output: string,
    ) => Promise<void>,
  ) => new OrbitBlockoutService({ encodeFrames } as unknown as FFmpegService);

  it('hands the encoder one numbered picture per frame and cleans up', async () => {
    let frames: string[] = [];
    let size: unknown;
    await serviceWith(async (pattern, fps, output) => {
      expect(fps).toBe(24);
      expect(output).toBe(path.join(dir, 'out.mp4'));
      expect(path.basename(pattern)).toBe('frame-%04d.png');
      const folder = path.dirname(pattern);
      frames = readdirSync(folder).sort();
      const { channels, height, width } = await sharp(
        path.join(folder, 'frame-0000.png'),
      ).metadata();
      size = { channels, height, width };
    }).render(SCENE, path.join(dir, 'out.mp4'));

    expect(frames).toHaveLength(24);
    expect(frames.at(-1)).toBe('frame-0023.png');
    expect(size).toEqual({ channels: 3, height: 128, width: 72 });
    expect(await readdir(dir)).toEqual([]);
  });

  it('removes the frames when encoding fails', async () => {
    let folder = '';
    await expect(
      serviceWith(async (pattern) => {
        folder = path.dirname(pattern);
        throw new Error('encoder failed');
      }).render(SCENE, path.join(dir, 'out.mp4')),
    ).rejects.toThrow('encoder failed');
    expect(folder).not.toBe('');
    expect(existsSync(folder)).toBe(false);
  });
});
