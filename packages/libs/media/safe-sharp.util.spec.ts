import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { safeSharp } from '@libs/media/safe-sharp.util';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const LINKED_SVG = (href: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="8" height="8"><image xlink:href="${href}" width="8" height="8"/></svg>`;

const sumOfPixels = (data: Buffer) =>
  data.reduce((total, byte) => total + byte, 0);

describe('safeSharp', () => {
  let directory: string;
  let redPng: Buffer;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'safe-sharp-'));
    redPng = await sharp({
      create: { background: 'red', channels: 3, height: 8, width: 8 },
    })
      .png()
      .toBuffer();
  });

  afterAll(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it('reads the formats the product accepts', async () => {
    const jpeg = await sharp(redPng).jpeg().toBuffer();
    const webp = await sharp(redPng).webp().toBuffer();

    for (const bytes of [redPng, jpeg, webp]) {
      const { width } = await safeSharp(bytes).metadata();
      expect(width).toBe(8);
    }
  });

  it('refuses an image over the pixel limit', async () => {
    await expect(
      safeSharp(redPng, { limitInputPixels: 32 })
        .metadata()
        .then(() =>
          safeSharp(redPng, { limitInputPixels: 32 }).raw().toBuffer(),
        ),
    ).rejects.toThrow(/pixel limit/i);
  });

  it('applies a default pixel limit when the caller sets none', async () => {
    const huge = await sharp({
      create: { background: 'red', channels: 3, height: 10_001, width: 10_001 },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();

    await expect(safeSharp(huge).raw().toBuffer()).rejects.toThrow(
      /pixel limit/i,
    );
  });

  it.each([
    ['a looser limit', 268_402_689],
    ['no limit', false],
    ['a zero limit', 0],
  ])('keeps the ceiling when a caller asks for %s', async (_name, limit) => {
    const huge = await sharp({
      create: { background: 'red', channels: 3, height: 10_001, width: 10_001 },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();

    await expect(
      safeSharp(huge, { limitInputPixels: limit }).raw().toBuffer(),
    ).rejects.toThrow(/pixel limit/i);
  });

  it('applies the ceiling to an array of inputs', async () => {
    const huge = await sharp({
      create: { background: 'red', channels: 3, height: 10_001, width: 10_001 },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();

    await expect(safeSharp([huge, huge]).raw().toBuffer()).rejects.toThrow(
      /pixel limit/i,
    );
  });

  it('renders an SVG from a buffer without reading a file it links to', async () => {
    const linked = join(directory, 'linked.png');
    await writeFile(linked, redPng);

    const { data } = await safeSharp(Buffer.from(LINKED_SVG('linked.png')))
      .raw()
      .toBuffer({ resolveWithObject: true });

    expect(sumOfPixels(data)).toBe(0);
  });

  it('refuses an SVG opened from a path', async () => {
    const svgPath = join(directory, 'drawing.svg');
    await writeFile(svgPath, LINKED_SVG('linked.png'));

    await expect(safeSharp(svgPath).raw().toBuffer()).rejects.toThrow(
      /unsupported image format/i,
    );
  });

  it('opens a generated canvas', async () => {
    const { info } = await safeSharp({
      create: { background: 'blue', channels: 3, height: 4, width: 4 },
    })
      .png()
      .toBuffer({ resolveWithObject: true });

    expect(info.width).toBe(4);
  });
});
