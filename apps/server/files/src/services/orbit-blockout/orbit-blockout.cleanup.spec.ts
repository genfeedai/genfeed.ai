import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { OrbitBlockoutService } from '@files/services/orbit-blockout/orbit-blockout.service';

let written = 0;
vi.mock('@libs/media/safe-sharp.util', () => ({
  safeSharp: () => {
    const picture = {
      png: () => picture,
      removeAlpha: () => picture,
      toFile: async (file: string) => {
        if (file.endsWith('frame-0000.png')) throw new Error('disk is full');
        await fs.writeFile(file, '');
        written += 1;
      },
    };
    return picture;
  },
}));

it('cleans up after a failed frame only once the others are written', async () => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'orbit-blockout-'));
  const remove = fs.rm.bind(fs);
  let writtenAtCleanup: number | undefined;
  const cleanup = vi.spyOn(fs, 'rm').mockImplementation((...args) => {
    writtenAtCleanup ??= written;
    return remove(...args);
  });
  try {
    await expect(
      new OrbitBlockoutService({} as FFmpegService).render(
        {
          characters: 1,
          durationSeconds: 1,
          height: 128,
          move: 'snap',
          width: 72,
        },
        path.join(dir, 'out.mp4'),
      ),
    ).rejects.toThrow('disk is full');
    expect(writtenAtCleanup).toBe(3);
    expect(await fs.readdir(dir)).toEqual([]);
  } finally {
    cleanup.mockRestore();
    await fs.rm(dir, { force: true, recursive: true });
  }
});
