import { overlayTitle } from '@files/services/thumbnails/thumbnail-title-overlay.util';
import sharp from 'sharp';

async function solidFrame(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { background: { b: 40, g: 40, r: 40 }, channels: 3, height, width },
  })
    .png()
    .toBuffer();
}

async function pixel(
  image: Buffer,
  left: number,
  top: number,
): Promise<[number, number, number]> {
  const data = await sharp(image)
    .extract({ height: 1, left, top, width: 1 })
    .removeAlpha()
    .raw()
    .toBuffer();
  return [data[0] ?? -1, data[1] ?? -1, data[2] ?? -1];
}

/** Count of pixels in the frame that are close to `color`. */
async function countNear(
  image: Buffer,
  color: [number, number, number],
): Promise<number> {
  const { data, info } = await sharp(image)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let count = 0;
  for (let offset = 0; offset < data.length; offset += info.channels) {
    const isNear = color.every(
      (value, index) => Math.abs((data[offset + index] ?? 0) - value) < 40,
    );
    if (isNear) count += 1;
  }
  return count;
}

describe('overlayTitle', () => {
  it('keeps the frame dimensions and darkens the bottom for the scrim', async () => {
    const frame = await solidFrame(540, 960);

    const { image: result } = await overlayTitle(
      frame,
      'Ship the open source studio',
    );

    const meta = await sharp(result).metadata();
    expect([meta.width, meta.height]).toEqual([540, 960]);
    const top = await pixel(result, 4, 4);
    const bottom = await pixel(result, 4, 955);
    expect(top[0]).toBe(40);
    expect(bottom[0]).toBeLessThan(top[0]);
  });

  it('returns the frame untouched for a blank title', async () => {
    const frame = await solidFrame(64, 64);

    expect(await overlayTitle(frame, '  ')).toEqual({ image: frame });
  });

  it('survives markup characters in the title', async () => {
    const frame = await solidFrame(540, 960);

    await expect(
      overlayTitle(frame, `<b>"Tom & Jerry's"</b>`),
    ).resolves.toMatchObject({ image: expect.any(Buffer) });
  });

  it('draws the last word in the accent colour and the rest in the text colour', async () => {
    const frame = await solidFrame(1080, 1920);

    const { image: result } = await overlayTitle(frame, 'sell execution', {
      accentColor: '#E83B3B',
      color: '#FFFFFF',
      fontFamily: 'INTER_BOLD',
      placement: 'top-left',
      textCase: 'upper',
    });

    expect(await countNear(result, [232, 59, 59])).toBeGreaterThan(2000);
    expect(await countNear(result, [255, 255, 255])).toBeGreaterThan(2000);
    // Top-left placement draws no scrim over the bottom of the frame.
    expect(await pixel(result, 4, 1915)).toEqual([40, 40, 40]);
  });

  it.each(['ANTON', 'FRAUNCES', 'DM_SANS_BOLD'])(
    'sets the title in %s, not the default font',
    async (fontFamily) => {
      const frame = await solidFrame(1080, 1920);

      const { image: inter } = await overlayTitle(frame, 'Same words here', {
        fontFamily: 'INTER_BOLD',
      });
      const { image: branded } = await overlayTitle(frame, 'Same words here', {
        fontFamily,
      });

      expect(await countNear(inter, [255, 255, 255])).not.toBe(
        await countNear(branded, [255, 255, 255]),
      );
    },
  );

  it('falls back to the default colour when a colour is not a hex value', async () => {
    const frame = await solidFrame(1080, 1920);

    const { image: result } = await overlayTitle(frame, 'Plain title', {
      accentColor: 'red',
      color: 'javascript:alert(1)',
    });

    expect(await countNear(result, [255, 255, 255])).toBeGreaterThan(500);
  });

  it('shrinks a long title to fit four lines', async () => {
    const frame = await solidFrame(540, 960);

    const { image: result } = await overlayTitle(
      frame,
      'Ship the entire open source studio to everyone on the internet today for free',
    );

    const meta = await sharp(result).metadata();
    expect([meta.width, meta.height]).toEqual([540, 960]);
  });
});

describe('overlayTitle on a tiny frame', () => {
  it('returns the frame untouched when it is too small to hold a title', async () => {
    const frame = await solidFrame(32, 32);

    expect(await overlayTitle(frame, 'Too small')).toEqual({ image: frame });
  });
});

describe('overlayTitle on a calm area', () => {
  const WIDTH = 800;
  const HEIGHT = 1000;
  const STYLE = { color: '#FFFFFF', placement: 'calm' } as const;

  /** A frame of one colour with a checkerboard over the bands that are busy. */
  async function scene(
    background: string,
    busy: { bottom?: boolean; top?: boolean },
  ): Promise<Buffer> {
    const squares = Buffer.from(
      `<svg width="${WIDTH}" height="400"><defs><pattern id="p" width="80" height="80" patternUnits="userSpaceOnUse"><rect width="40" height="40" fill="#2040a0"/><rect x="40" y="40" width="40" height="40" fill="#e0c020"/></pattern></defs><rect width="${WIDTH}" height="400" fill="url(#p)"/></svg>`,
    );
    return sharp({
      create: { background, channels: 3, height: HEIGHT, width: WIDTH },
    })
      .composite([
        ...(busy.top ? [{ input: squares, left: 0, top: 0 }] : []),
        ...(busy.bottom ? [{ input: squares, left: 0, top: 600 }] : []),
      ])
      .png()
      .toBuffer();
  }

  async function changedRows(before: Buffer, after: Buffer): Promise<number[]> {
    const [from, to] = await Promise.all(
      [before, after].map((image) =>
        sharp(image).removeAlpha().raw().toBuffer(),
      ),
    );
    const rows: number[] = [];
    for (let y = 0; y < HEIGHT; y += 1) {
      const start = y * WIDTH * 3;
      const end = start + WIDTH * 3;
      if (!from?.subarray(start, end).equals(to?.subarray(start, end) ?? from))
        rows.push(y);
    }
    return rows;
  }

  it('sits on an empty top and leaves the rest of the picture alone', async () => {
    const frame = await scene('#1a4a90', { bottom: true });

    const { edge, image } = await overlayTitle(frame, 'Open on Sunday', STYLE);

    expect(edge).toBe('top');
    const rows = await changedRows(frame, image);
    expect(rows.length).toBeGreaterThan(20);
    expect(rows.at(-1)).toBeLessThan(HEIGHT / 2);
  });

  it('uses an empty bottom, with no scrim, when the top is busy', async () => {
    const frame = await scene('#1a4a90', { top: true });

    const { edge, image } = await overlayTitle(frame, 'Open on Sunday', STYLE);

    expect(edge).toBe('bottom');
    expect(await pixel(image, 4, HEIGHT - 5)).toEqual([26, 74, 144]);
    expect((await changedRows(frame, image))[0]).toBeGreaterThan(HEIGHT / 2);
  });

  it('falls back to the bottom scrim when both edges are busy', async () => {
    const frame = await scene('#1a4a90', { bottom: true, top: true });

    const calm = await overlayTitle(frame, 'Open on Sunday', STYLE);
    const bottom = await overlayTitle(frame, 'Open on Sunday', {
      ...STYLE,
      placement: 'bottom',
    });

    expect(calm.edge).toBe('bottom');
    expect(calm.image.equals(bottom.image)).toBe(true);
  });

  it('counts a rough plain wall as empty', async () => {
    const plaster = await sharp({
      create: {
        background: '#808080',
        channels: 3,
        height: HEIGHT / 10,
        noise: { mean: 60, sigma: 5, type: 'gaussian' },
        width: WIDTH / 10,
      },
    })
      .resize(WIDTH, HEIGHT)
      .png()
      .toBuffer();

    const { edge } = await overlayTitle(plaster, 'Open on Sunday', STYLE);

    expect(edge).toBe('top');
  });

  it('turns the text dark and drops an unreadable accent on a pale sky', async () => {
    const frame = await scene('#d8e8f4', { bottom: true });

    const { edge, image } = await overlayTitle(frame, 'Open on Sunday', {
      ...STYLE,
      accentColor: '#ffee88',
    });

    expect(edge).toBe('top');
    expect(await countNear(image, [17, 17, 17])).toBeGreaterThan(1000);
    expect(await countNear(image, [255, 238, 136])).toBe(0);
  });
});
