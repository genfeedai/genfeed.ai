import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { AnnotationShapeData } from '@genfeedai/contracts/types';
import { buildAnnotationSvg } from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';

/** Largest source image an annotation node reads, in bytes and decoded pixels. */
export const ANNOTATION_SOURCE_MAX_BYTES = 25 * 1024 * 1024;
const ANNOTATION_SOURCE_MAX_PIXELS = 50_000_000;

export interface AnnotatedImage {
  data: Buffer;
  height: number;
  width: number;
}

/** Reads a stream into memory, refusing one that grows past `maxBytes`. */
export const readStreamCapped = traced(
  'readStreamCapped',
  async (stream: NodeJS.ReadableStream, maxBytes: number): Promise<Buffer> => {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > maxBytes) {
        throw new Error(
          `The source image is larger than ${Math.round(maxBytes / (1024 * 1024))} MB`,
        );
      }
      chunks.push(buffer);
    }
    return Buffer.concat(chunks);
  },
);

/** Only what this util needs of the files client. */
export type AnnotationFiles = Pick<FilesClientService, 'processImage'>;

/** EXIF orientations 5 to 8 turn the image a quarter, so width and height swap. */
const QUARTER_TURN_ORIENTATION_MIN = 5;

/**
 * Draws the shapes over the image as a PNG. EXIF rotation is applied first, so the normalized
 * coordinates land where the editor showed them. The files service opens the image: it is read
 * once for its size, then again to rotate it and draw the overlay.
 */
export const renderAnnotatedImage = traced(
  'renderAnnotatedImage',
  async (
    source: Buffer,
    shapes: readonly AnnotationShapeData[],
    files: AnnotationFiles,
  ): Promise<AnnotatedImage> => {
    const probe = await files.processImage(source, {
      limitInputPixels: ANNOTATION_SOURCE_MAX_PIXELS,
      outputs: [],
    });
    const { height, orientation, width } = probe.metadata;
    if (!width || !height) {
      throw new Error('The source image has no readable dimensions');
    }
    const isQuarterTurn =
      orientation !== undefined && orientation >= QUARTER_TURN_ORIENTATION_MIN;
    const uprightWidth = isQuarterTurn ? height : width;
    const uprightHeight = isQuarterTurn ? width : height;

    const svg = buildAnnotationSvg(shapes, uprightWidth, uprightHeight);
    const rendered = await files.processImage(source, {
      limitInputPixels: ANNOTATION_SOURCE_MAX_PIXELS,
      outputs: [
        {
          encode: { format: 'png' },
          steps: [
            { op: 'rotate' },
            {
              inputBase64: Buffer.from(svg).toString('base64'),
              op: 'compositeSvg',
            },
          ],
        },
      ],
    });
    const [output] = rendered.outputs;
    if (!output) {
      throw new Error('The annotated image could not be rendered');
    }
    return {
      data: output.data,
      height: output.height,
      width: output.width,
    };
  },
);
