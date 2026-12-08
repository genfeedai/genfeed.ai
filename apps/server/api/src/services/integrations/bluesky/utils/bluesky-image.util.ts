import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { ImageProcessOutputRequest } from '@genfeedai/contracts/api-types/contracts';
import { traced } from '@libs/tracing/traced';

/** Bluesky rejects an image blob larger than this (app.bsky.embed.images). */
export const BLUESKY_MAX_IMAGE_BYTES = 1_000_000;

const PASSTHROUGH_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);
const LONGEST_EDGES = [2048, 1600, 1200, 900, 600] as const;
const JPEG_QUALITIES = [85, 70, 55] as const;

export interface PreparedBlueskyImage {
  buffer: Buffer;
  height: number;
  mimeType: string;
  width: number;
}

/** Only what this util needs of the files client, so callers and specs pass a small object. */
export type BlueskyImageFiles = Pick<FilesClientService, 'processImage'>;

/** Every size and quality to try, biggest and best first. */
const ENCODE_LADDER: ImageProcessOutputRequest[] = LONGEST_EDGES.flatMap(
  (edge) =>
    JPEG_QUALITIES.map(
      (quality): ImageProcessOutputRequest => ({
        encode: { format: 'jpeg', mozjpeg: true, quality },
        steps: [
          { op: 'rotate' },
          {
            fit: 'inside',
            height: edge,
            op: 'resize',
            width: edge,
            withoutEnlargement: true,
          },
          { background: '#ffffff', op: 'flatten' },
        ],
      }),
    ),
);

/**
 * An image Bluesky will accept. A small JPEG, PNG or WebP goes up unchanged;
 * anything else, or anything over 1 MB, is re-encoded as a JPEG at the largest
 * size and quality that fits. An animated image becomes its first frame.
 */
export const prepareBlueskyImage = traced(
  'prepareBlueskyImage',
  async (
    input: Buffer,
    declaredType: string,
    files: BlueskyImageFiles,
  ): Promise<PreparedBlueskyImage> => {
    const mimeType = declaredType.split(';')[0].trim().toLowerCase();
    const passthrough =
      input.byteLength <= BLUESKY_MAX_IMAGE_BYTES &&
      PASSTHROUGH_TYPES.has(mimeType);

    // The files service opens the image: this process never decodes it. A
    // passthrough only needs the size; anything else also gets the size ladder.
    const processed = await files.processImage(input, {
      firstUnderBytes: BLUESKY_MAX_IMAGE_BYTES,
      outputs: passthrough ? [] : ENCODE_LADDER,
    });
    const { height, width } = processed.metadata;
    if (!width || !height) {
      throw new Error('Bluesky image has no readable dimensions');
    }

    if (passthrough) {
      return { buffer: input, height, mimeType, width };
    }

    const fitted = processed.outputs.at(-1);
    if (fitted && fitted.data.byteLength <= BLUESKY_MAX_IMAGE_BYTES) {
      return {
        buffer: fitted.data,
        height: fitted.height,
        mimeType: 'image/jpeg',
        width: fitted.width,
      };
    }

    throw new Error('Bluesky image could not be reduced below 1 MB');
  },
);
