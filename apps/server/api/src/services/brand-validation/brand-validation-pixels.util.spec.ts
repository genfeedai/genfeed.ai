import { decodeBrandImage } from '@api/services/brand-validation/brand-validation-pixels.util';
import { fakeProcessImage } from '@api/services/files-microservice/client/image-process.fixture';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

const failing = (status: number) => ({
  processImage: async () => {
    throw Object.assign(new Error(`status ${status}`), {
      response: { status },
    });
  },
});

describe('decodeBrandImage', () => {
  it('decodes a still into bounded RGBA through the files service', async () => {
    const png = await sharp({
      create: { background: '#336699', channels: 3, height: 8, width: 16 },
    })
      .png()
      .toBuffer();

    const decoded = await decodeBrandImage(png, {
      processImage: fakeProcessImage,
    });

    expect(decoded?.frames[0]).toMatchObject({ height: 8, width: 16 });
    expect(decoded?.frames[0].rgba.slice(0, 4)).toEqual(
      Uint8Array.from([0x33, 0x66, 0x99, 255]),
    );
  });

  it('answers null without a files client, for bytes it cannot read and for an outage', async () => {
    const bytes = Buffer.from('not an image');

    expect(await decodeBrandImage(bytes, undefined)).toBeNull();
    expect(await decodeBrandImage(bytes, failing(422))).toBeNull();
    expect(await decodeBrandImage(bytes, failing(503))).toBeNull();
  });

  it('lets a caller that must tell the two apart see the outage', async () => {
    const bytes = Buffer.from('not an image');

    await expect(
      decodeBrandImage(bytes, failing(503), { propagateOutages: true }),
    ).rejects.toThrow('status 503');
    expect(
      await decodeBrandImage(bytes, failing(422), { propagateOutages: true }),
    ).toBeNull();
  });
});
