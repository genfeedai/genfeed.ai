import { Readable } from 'node:stream';
import {
  readStreamCapped,
  renderAnnotatedImage,
} from '@api/collections/workflows/utils/annotation-image-render.util';
import { describe, expect, it, vi } from 'vitest';

function files(metadata: {
  height?: number;
  orientation?: number;
  width?: number;
}) {
  const processImage = vi.fn(async (_input: Buffer, request) => ({
    decoder: 'test',
    metadata,
    outputs: request.outputs.map(() => ({
      channels: 4,
      data: Buffer.from('png-bytes'),
      format: 'png',
      height: 100,
      width: 200,
    })),
  }));
  return { files: { processImage }, processImage };
}

const RECTANGLE = {
  height: 0.5,
  id: 'a',
  kind: 'rectangle' as const,
  width: 0.5,
  x: 0.25,
  y: 0.25,
};

describe('renderAnnotatedImage', () => {
  it('reads the size, then rotates and draws the overlay in the files service', async () => {
    const { files: client, processImage } = files({ height: 100, width: 200 });
    const source = Buffer.from('source');

    const result = await renderAnnotatedImage(source, [RECTANGLE], client);

    expect(result.data.toString()).toBe('png-bytes');
    expect(result).toMatchObject({ height: 100, width: 200 });
    expect(processImage).toHaveBeenCalledTimes(2);
    const [first, second] = processImage.mock.calls.map((call) => call[1]);
    expect(first).toMatchObject({ limitInputPixels: 50_000_000, outputs: [] });
    expect(
      second.outputs[0].steps.map((step: { op: string }) => step.op),
    ).toEqual(['rotate', 'compositeSvg']);
    expect(second.outputs[0].encode).toEqual({ format: 'png' });
  });

  it('draws the shapes at the size of the image', async () => {
    const { files: client, processImage } = files({ height: 100, width: 200 });

    await renderAnnotatedImage(Buffer.from('s'), [RECTANGLE], client);

    const overlay = processImage.mock.calls[1][1].outputs[0].steps[1];
    const svg = Buffer.from(overlay.inputBase64, 'base64').toString();
    expect(svg).toContain('width="200"');
    expect(svg).toContain('height="100"');
  });

  it('swaps width and height for a quarter-turn EXIF orientation', async () => {
    const { files: client, processImage } = files({
      height: 100,
      orientation: 6,
      width: 200,
    });

    await renderAnnotatedImage(Buffer.from('s'), [RECTANGLE], client);

    const overlay = processImage.mock.calls[1][1].outputs[0].steps[1];
    const svg = Buffer.from(overlay.inputBase64, 'base64').toString();
    expect(svg).toContain('width="100"');
    expect(svg).toContain('height="200"');
  });

  it('refuses an image with no readable size without drawing', async () => {
    const { files: client, processImage } = files({});

    await expect(
      renderAnnotatedImage(Buffer.from('s'), [RECTANGLE], client),
    ).rejects.toThrow('no readable dimensions');
    expect(processImage).toHaveBeenCalledTimes(1);
  });
});

describe('readStreamCapped', () => {
  it('returns the bytes of a stream within the cap', async () => {
    const bytes = await readStreamCapped(
      Readable.from([Buffer.from('abc')]),
      10,
    );
    expect(bytes.toString()).toBe('abc');
  });

  it('refuses a stream past the cap', async () => {
    await expect(
      readStreamCapped(Readable.from([Buffer.alloc(11)]), 10),
    ).rejects.toThrow('larger than');
  });
});
