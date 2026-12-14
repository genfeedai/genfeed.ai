import { addTrendDigestAngles } from '@api/collections/workflows/utils/trend-digest-angles.util';
import { describe, expect, it, vi } from 'vitest';

const clip = (id: number) => ({
  platform: 'tiktok',
  topic: `Clip ${id}`,
  type: 'video' as const,
  viralScore: 90,
});
const BRAND = { description: 'AI video for ads', label: 'Genfeed' };

describe('addTrendDigestAngles', () => {
  it('keeps the rows the model gave no idea for', async () => {
    const generateDigestAngles = vi.fn().mockResolvedValue(
      new Map([
        [
          1,
          {
            angle: 'Your buyers ask this.',
            caption: 'Caption',
            format: 'Video',
            hook: 'Hook',
          },
        ],
      ]),
    );

    const items = await addTrendDigestAngles(
      { generateDigestAngles },
      [clip(1), clip(2)],
      BRAND,
    );

    expect(generateDigestAngles).toHaveBeenCalledWith(
      [clip(1), clip(2)],
      BRAND,
    );
    expect(items).toEqual([
      clip(1),
      {
        ...clip(2),
        angle: 'Your buyers ask this.',
        postIdea: { caption: 'Caption', format: 'Video', hook: 'Hook' },
      },
    ]);
  });

  it('asks for nothing when the digest is empty', async () => {
    const generateDigestAngles = vi.fn();

    expect(
      await addTrendDigestAngles({ generateDigestAngles }, [], BRAND),
    ).toEqual([]);
    expect(generateDigestAngles).not.toHaveBeenCalled();
  });
});
