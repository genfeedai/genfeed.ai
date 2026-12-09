import {
  BLUESKY_MAX_IMAGE_BYTES,
  type BlueskyImageFiles,
  prepareBlueskyImage,
} from '@api/services/integrations/bluesky/utils/bluesky-image.util';
import { describe, expect, it, vi } from 'vitest';

type Processed = Awaited<ReturnType<BlueskyImageFiles['processImage']>>;

function files(processed: Partial<Processed> & Pick<Processed, 'metadata'>) {
  const processImage = vi.fn(async () => ({
    decoder: 'test',
    outputs: [],
    ...processed,
  }));
  return { files: { processImage } as BlueskyImageFiles, processImage };
}

const bytes = (length: number) => Buffer.alloc(length, 1);

describe('prepareBlueskyImage', () => {
  it('uploads a small PNG unchanged with the size the files service read', async () => {
    const input = bytes(500);
    const { files: client, processImage } = files({
      metadata: { format: 'png', height: 40, width: 80 },
    });

    const prepared = await prepareBlueskyImage(input, 'image/png', client);

    expect(prepared.buffer).toBe(input);
    expect(prepared).toMatchObject({
      height: 40,
      mimeType: 'image/png',
      width: 80,
    });
    // Nothing to re-encode: only the size is asked for.
    expect(processImage).toHaveBeenCalledWith(
      input,
      expect.objectContaining({ outputs: [] }),
    );
  });

  it('asks for the whole size ladder and uses the first output that fits', async () => {
    const input = bytes(BLUESKY_MAX_IMAGE_BYTES + 1);
    const fitted = {
      channels: 3,
      data: bytes(900_000),
      format: 'jpeg',
      height: 1200,
      width: 900,
    };
    const { files: client, processImage } = files({
      metadata: { format: 'png', height: 3000, width: 2000 },
      outputs: [{ ...fitted, data: bytes(1_200_000) }, fitted],
    });

    const prepared = await prepareBlueskyImage(input, 'image/png', client);

    expect(prepared).toMatchObject({
      height: 1200,
      mimeType: 'image/jpeg',
      width: 900,
    });
    expect(prepared.buffer.byteLength).toBeLessThanOrEqual(
      BLUESKY_MAX_IMAGE_BYTES,
    );
    const [, request] = processImage.mock.calls[0] as unknown as [
      Buffer,
      { firstUnderBytes: number; outputs: unknown[] },
    ];
    expect(request.firstUnderBytes).toBe(BLUESKY_MAX_IMAGE_BYTES);
    expect(request.outputs).toHaveLength(15);
  });

  it('re-encodes a GIF even when it is small', async () => {
    const input = bytes(400);
    const jpeg = {
      channels: 3,
      data: bytes(300),
      format: 'jpeg',
      height: 20,
      width: 20,
    };
    const { files: client } = files({
      metadata: { format: 'gif', height: 20, width: 20 },
      outputs: [jpeg],
    });

    const prepared = await prepareBlueskyImage(input, 'image/gif', client);

    expect(prepared.mimeType).toBe('image/jpeg');
  });

  it('gives up when no size fits', async () => {
    const tooBig = {
      channels: 3,
      data: bytes(BLUESKY_MAX_IMAGE_BYTES + 10),
      format: 'jpeg',
      height: 600,
      width: 600,
    };
    const { files: client } = files({
      metadata: { format: 'png', height: 4000, width: 4000 },
      outputs: [tooBig],
    });

    await expect(
      prepareBlueskyImage(bytes(2_000_000), 'image/png', client),
    ).rejects.toThrow('could not be reduced below 1 MB');
  });

  it('rejects an image with no readable size', async () => {
    const { files: client } = files({ metadata: { format: 'png' } });

    await expect(
      prepareBlueskyImage(bytes(100), 'image/png', client),
    ).rejects.toThrow('no readable dimensions');
  });

  it('passes on a files-service refusal so the post fails with a media error', async () => {
    const refusing = {
      processImage: vi.fn(async () => {
        throw new Error('image_unreadable');
      }),
    } as unknown as BlueskyImageFiles;

    await expect(
      prepareBlueskyImage(bytes(100), 'image/png', refusing),
    ).rejects.toThrow('image_unreadable');
  });
});
