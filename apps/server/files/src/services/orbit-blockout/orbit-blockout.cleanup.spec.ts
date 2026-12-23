import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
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
        await writeFile(file, '');
        written += 1;
      },
    };
    return picture;
  },
}));

it('waits for the other frames before it cleans up after a failed one', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'orbit-blockout-'));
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
    expect(written).toBe(3);
    expect(await readdir(dir)).toEqual([]);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});
