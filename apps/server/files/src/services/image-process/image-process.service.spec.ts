import { randomBytes } from 'node:crypto';
import { ImageProcessService } from '@files/services/image-process/image-process.service';
import {
  gridCellCrops,
  type ImageProcessRequest,
} from '@genfeedai/contracts/api-types/contracts';
import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';

async function png(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      background: { b: 40, g: 120, r: 200 },
      channels: 3,
      height,
      width,
    },
  })
    .png()
    .toBuffer();
}

const b64 = (bytes: Buffer | string) => Buffer.from(bytes).toString('base64');

describe('ImageProcessService', () => {
  const service = new ImageProcessService();
  let sheet: Buffer;

  beforeAll(async () => {
    sheet = await png(300, 300);
  });

  const run = (request: Partial<ImageProcessRequest>) =>
    service.process(
      service.parse({ inputBase64: b64(sheet), outputs: [], ...request }),
    );

  it('cuts the nine inset frames from a real sheet in reading order', async () => {
    const pixels = Buffer.alloc(90 * 90 * 3);
    for (let i = 0; i < 90 * 90; i++)
      pixels[i * 3] = Math.floor(i / 2700) * 3 + Math.floor((i % 90) / 30);
    const input = await sharp(pixels, {
      raw: { width: 90, height: 90, channels: 3 },
    })
      .png()
      .toBuffer();
    const crops = gridCellCrops({ width: 90, height: 90 }, 3, 3, 2);
    const result = await run({
      inputBase64: b64(input),
      outputs: crops.map((crop) => ({
        steps: [{ op: 'rotate' }, crop],
        encode: { format: 'png' },
      })),
    });
    expect(result.outputs).toHaveLength(9);
    for (const [index, frame] of result.outputs.entries()) {
      expect(frame).toMatchObject({ width: 26, height: 26 });
      const data = await sharp(Buffer.from(frame.dataBase64, 'base64'))
        .extractChannel(0)
        .raw()
        .toBuffer();
      expect(data.equals(Buffer.alloc(26 * 26, index))).toBe(true);
    }
    expect(() => gridCellCrops({ width: 90, height: 90 }, 4, 4, 0)).toThrow(
      '90×90 into a 4×4',
    );
  });
  it('reads the format and size without making an output', async () => {
    const result = await run({});

    expect(result.metadata).toMatchObject({
      format: 'png',
      height: 300,
      width: 300,
    });
    expect(result.outputs).toEqual([]);
    expect(result.decoder).toMatch(/^sharp\/libvips-/);
  });

  it('crops a tile and encodes it as a PNG', async () => {
    const result = await run({
      outputs: [
        {
          encode: { format: 'png' },
          steps: [
            { height: 100, left: 100, op: 'extract', top: 0, width: 100 },
          ],
        },
      ],
    });

    expect(result.outputs).toHaveLength(1);
    expect(result.outputs[0]).toMatchObject({
      format: 'png',
      height: 100,
      width: 100,
    });
    const tile = Buffer.from(result.outputs[0].dataBase64, 'base64');
    expect((await sharp(tile).metadata()).width).toBe(100);
  });

  it('crops one cell of an even grid from the image size', async () => {
    const wide = await png(301, 200);
    const result = await service.process(
      service.parse({
        inputBase64: b64(wide),
        outputs: [
          {
            encode: { format: 'png' },
            steps: [
              { column: 2, columns: 3, op: 'extractCell', row: 1, rows: 2 },
            ],
          },
        ],
      }),
    );

    // 301 / 3 and 200 / 2, rounded down.
    expect(result.outputs[0]).toMatchObject({ height: 100, width: 100 });
  });

  it('refuses a grid cell on an image too small to split', async () => {
    const tiny = await png(2, 2);
    await expect(
      service.process(
        service.parse({
          inputBase64: b64(tiny),
          outputs: [
            {
              encode: { format: 'png' },
              steps: [
                { column: 0, columns: 3, op: 'extractCell', row: 0, rows: 3 },
              ],
            },
          ],
        }),
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('returns raw 4-channel pixels after srgb and ensureAlpha', async () => {
    const result = await run({
      outputs: [
        {
          encode: { format: 'raw' },
          steps: [
            { fit: 'inside', height: 8, op: 'resize', width: 8 },
            { op: 'srgb' },
            { op: 'ensureAlpha' },
          ],
        },
        {
          encode: { format: 'raw' },
          steps: [{ op: 'removeAlpha' }],
        },
      ],
    });

    const [out, opaque] = result.outputs;
    expect(opaque.channels).toBe(3);
    expect(out.channels).toBe(4);
    expect(Buffer.from(out.dataBase64, 'base64').byteLength).toBe(
      out.width * out.height * 4,
    );
  });

  it('renders a small SVG at the density a 1024 px logo download needs', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#336699"/></svg>';

    const result = await service.process(
      service.parse({
        density: 3_072,
        inputBase64: b64(svg),
        outputs: [
          {
            encode: { format: 'png' },
            steps: [{ fit: 'inside', height: 1024, op: 'resize', width: 1024 }],
          },
        ],
      }),
    );

    expect(result.outputs[0].width).toBe(1024);
  });

  it('refuses an image over the pixel limit the caller asked for', async () => {
    await expect(run({ limitInputPixels: 1_000 })).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
  });

  it('refuses bytes that are not an image', async () => {
    await expect(
      service.process(
        service.parse({ inputBase64: b64('not an image'), outputs: [] }),
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('stops a size ladder at the first output that fits', async () => {
    const noisy = await sharp(randomBytes(600 * 600 * 3), {
      raw: { channels: 3, height: 600, width: 600 },
    })
      .png()
      .toBuffer();

    const result = await service.process(
      service.parse({
        firstUnderBytes: 20_000,
        inputBase64: b64(noisy),
        outputs: [
          { encode: { format: 'jpeg', quality: 95 }, steps: [] },
          {
            encode: { format: 'jpeg', quality: 40 },
            steps: [{ fit: 'inside', height: 200, op: 'resize', width: 200 }],
          },
          { encode: { format: 'jpeg', quality: 10 }, steps: [] },
        ],
      }),
    );

    const last = result.outputs.at(-1);
    expect(last).toBeDefined();
    expect(
      Buffer.from(last?.dataBase64 ?? '', 'base64').byteLength,
    ).toBeLessThanOrEqual(20_000);
    expect(result.outputs.length).toBeLessThan(3);
  });

  it('draws an SVG overlay passed as bytes', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#ff0000"/></svg>';
    const result = await run({
      outputs: [
        {
          encode: { format: 'raw' },
          steps: [{ inputBase64: b64(svg), op: 'compositeSvg' }],
        },
      ],
    });

    const pixels = Buffer.from(result.outputs[0].dataBase64, 'base64');
    expect([pixels[0], pixels[1], pixels[2]]).toEqual([255, 0, 0]);
  });

  it('applies the EXIF orientation before drawing the overlay', async () => {
    const turned = await sharp({
      create: {
        background: { b: 255, g: 255, r: 255 },
        channels: 3,
        height: 100,
        width: 200,
      },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="200"><rect width="100" height="50" fill="#ff0000"/></svg>';

    const result = await service.process(
      service.parse({
        inputBase64: b64(turned),
        outputs: [
          {
            encode: { format: 'raw' },
            steps: [
              { op: 'rotate' },
              { inputBase64: b64(svg), op: 'compositeSvg' },
            ],
          },
        ],
      }),
    );

    const [out] = result.outputs;
    expect(result.metadata.orientation).toBe(6);
    expect({ height: out.height, width: out.width }).toEqual({
      height: 200,
      width: 100,
    });
    const pixels = Buffer.from(out.dataBase64, 'base64');
    const at = (x: number, y: number) => {
      const offset = (y * out.width + x) * out.channels;
      return [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
    };
    expect(at(10, 10)).toEqual([255, 0, 0]);
    expect(at(10, 150)).toEqual([255, 255, 255]);
  });

  it('renders an SVG that links another file without reading it', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="40" height="40"><image xlink:href="/etc/hostname" width="40" height="40"/><rect width="10" height="10" fill="#00ff00"/></svg>';
    const result = await service.process(
      service.parse({
        inputBase64: b64(svg),
        outputs: [{ encode: { format: 'png' }, steps: [] }],
      }),
    );

    expect(result.metadata.format).toBe('svg');
    expect(result.outputs[0]).toMatchObject({ height: 40, width: 40 });
  });

  it.each([
    [{}],
    [{ inputBase64: '', outputs: [] }],
    [
      {
        inputBase64: 'AAAA',
        outputs: [{ encode: { format: 'gif' }, steps: [] }],
      },
    ],
    [
      {
        inputBase64: 'AAAA',
        outputs: [{ encode: { format: 'png' }, steps: [{ op: 'blur' }] }],
      },
    ],
    [{ inputBase64: 'AAAA', limitInputPixels: 999_999_999, outputs: [] }],
    [
      {
        inputBase64: 'AAAA',
        outputs: [
          {
            encode: { format: 'png' },
            steps: [{ height: 20_000, op: 'resize' }],
          },
        ],
      },
    ],
    [{ inputBase64: 'AAAA', outputs: [], unexpected: true }],
    [
      {
        inputBase64: 'AAAA',
        outputs: [
          {
            encode: { format: 'png' },
            steps: [
              { column: 3, columns: 3, op: 'extractCell', row: 0, rows: 3 },
            ],
          },
        ],
      },
    ],
  ])('rejects the request %j before opening anything', (body) => {
    expect(() => service.parse(body)).toThrow(BadRequestException);
  });
});
