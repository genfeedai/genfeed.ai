import { checkFramePalette } from '@api/collections/visual-projects/utils/visual-frame-palette-check.util';
import { fakeProcessImage } from '@api/services/files-microservice/client/image-process.fixture';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

const palette = [
  { role: 'Primary', color: '#112233' },
  { role: 'Accent', color: '#E63946' },
];

/** A frame whose left part is `main` and whose right part is `side`. */
async function frame(
  main: string,
  side?: string,
  sideShare = 0.5,
  time = '0.00s',
) {
  const width = 100;
  const sideWidth = Math.round(width * sideShare);
  const base = sharp({
    create: { width, height: 100, channels: 3, background: main },
  });
  const bytes = await (side
    ? base.composite([
        {
          input: {
            create: {
              width: sideWidth,
              height: 100,
              channels: 3,
              background: side,
            },
          },
          left: width - sideWidth,
          top: 0,
        },
      ])
    : base
  )
    .png()
    .toBuffer();
  return { bytes, time };
}

const files = { processImage: fakeProcessImage };

describe('checkFramePalette', () => {
  it('passes frames made of palette colours', async () => {
    const frames = [
      await frame('#112233', '#E63946'),
      await frame('#112233'),
      await frame('#E63946', '#112233'),
    ];
    expect(await checkFramePalette(frames, palette, files)).toEqual({
      status: 'passed',
      issues: [],
    });
  });

  it('allows black, white and grey, which carry no hue', async () => {
    const frames = [
      await frame('#112233', '#FFFFFF'),
      await frame('#000000', '#808080'),
      await frame('#112233'),
    ];
    expect((await checkFramePalette(frames, palette, files)).status).toBe(
      'passed',
    );
  });

  it('names a dominant colour outside the palette and the frame it is in', async () => {
    const frames = [
      await frame('#112233'),
      await frame('#112233', '#2EC4B6', 0.4, '4.97s'),
      await frame('#112233'),
    ];
    expect(await checkFramePalette(frames, palette, files)).toEqual({
      status: 'failed',
      issues: [
        'Colour #2EC4B6 covers 40% of the frame at 4.97s and is outside the approved palette (closest: Primary #112233).',
      ],
    });
  });

  it('ignores an off-palette colour that covers only a sliver of the frame', async () => {
    const frames = [await frame('#112233', '#2EC4B6', 0.02)];
    expect((await checkFramePalette(frames, palette, files)).status).toBe(
      'passed',
    );
  });

  it('is not checked, never passed, without a palette or with frames it cannot read', async () => {
    expect(
      await checkFramePalette([await frame('#2EC4B6')], [], files),
    ).toEqual({
      status: 'not_checked',
      issues: [],
    });
    expect(
      await checkFramePalette(
        [{ bytes: Buffer.from('not an image'), time: '0.00s' }],
        palette,
        files,
      ),
    ).toEqual({ status: 'not_checked', issues: [] });
  });

  it('leaves a 422 from the files service not checked but lets an outage through', async () => {
    const unreadable = {
      processImage: async () => {
        throw Object.assign(new Error('unreadable'), {
          response: { status: 422 },
        });
      },
    };
    const outage = {
      processImage: async () => {
        throw Object.assign(new Error('unavailable'), {
          response: { status: 503 },
        });
      },
    };
    const frames = [await frame('#2EC4B6')];

    expect(await checkFramePalette(frames, palette, unreadable)).toEqual({
      status: 'not_checked',
      issues: [],
    });
    await expect(checkFramePalette(frames, palette, outage)).rejects.toThrow(
      'unavailable',
    );
  });
});
