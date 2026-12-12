/**
 * Image processing contract.
 *
 * The API never decodes an image itself. A crafted file can crash or exhaust
 * the process that opens it, so the bytes go to the files service, which opens
 * them through the hardened `safeSharp` wrapper. The request is a closed
 * vocabulary of steps, not arbitrary sharp calls: the files service validates
 * every field and bounds every size before it touches a pixel.
 */

import { z } from 'zod';

/** Largest decoded image (width x height) the files service will open. */
export const IMAGE_PROCESS_MAX_INPUT_PIXELS = 100_000_000;

/** Most outputs one request may ask for (a 3 x 3 sheet needs eight). */
export const IMAGE_PROCESS_MAX_OUTPUTS = 16;

/** Most steps one output may chain. */
export const IMAGE_PROCESS_MAX_STEPS = 8;

/** Largest edge a resize or extract may name. */
export const IMAGE_PROCESS_MAX_EDGE = 16_384;

const edgeSchema = z.number().int().min(1).max(IMAGE_PROCESS_MAX_EDGE);
const offsetSchema = z.number().int().min(0).max(IMAGE_PROCESS_MAX_EDGE);

/** Bytes as base64, so they travel in the JSON body the files service reads. */
const base64Schema = z.string().min(1);

export const imageProcessStepSchema = z.discriminatedUnion('op', [
  /** Applies the EXIF orientation. */
  z.object({ op: z.literal('rotate') }).strict(),
  z
    .object({
      fit: z.enum(['cover', 'contain', 'fill', 'inside', 'outside']).optional(),
      height: edgeSchema.optional(),
      kernel: z.enum(['nearest', 'lanczos3']).optional(),
      op: z.literal('resize'),
      width: edgeSchema.optional(),
      withoutEnlargement: z.boolean().optional(),
    })
    .strict()
    .refine((step) => step.width !== undefined || step.height !== undefined, {
      message: 'resize needs a width or a height',
    }),
  z
    .object({
      height: edgeSchema,
      left: offsetSchema,
      op: z.literal('extract'),
      top: offsetSchema,
      width: edgeSchema,
    })
    .strict(),
  /**
   * One cell of an even grid over the decoded image, sized from the image's
   * own width and height (a 3 x 3 angle sheet is `rows: 3, columns: 3`).
   */
  z
    .object({
      column: z.number().int().min(0).max(63),
      columns: z.number().int().min(1).max(64),
      op: z.literal('extractCell'),
      row: z.number().int().min(0).max(63),
      rows: z.number().int().min(1).max(64),
    })
    .strict()
    .refine((step) => step.row < step.rows && step.column < step.columns, {
      message: 'extractCell names a cell outside its grid',
    }),
  z
    .object({
      background: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      op: z.literal('flatten'),
    })
    .strict(),
  z.object({ op: z.literal('grayscale') }).strict(),
  z.object({ op: z.literal('srgb') }).strict(),
  z.object({ op: z.literal('ensureAlpha') }).strict(),
  z.object({ op: z.literal('removeAlpha') }).strict(),
  /** Draws an SVG (as bytes, never a path) over the image. */
  z
    .object({
      inputBase64: base64Schema,
      op: z.literal('compositeSvg'),
    })
    .strict(),
]);

export const imageProcessEncodeSchema = z.discriminatedUnion('format', [
  z
    .object({
      compressionLevel: z.number().int().min(0).max(9).optional(),
      format: z.literal('png'),
    })
    .strict(),
  z
    .object({
      format: z.literal('jpeg'),
      mozjpeg: z.boolean().optional(),
      quality: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  z
    .object({
      format: z.literal('webp'),
      quality: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  /** Uncompressed 8-bit pixels, row by row, for callers that read pixels. */
  z.object({ format: z.literal('raw') }).strict(),
]);

export const imageProcessOutputRequestSchema = z
  .object({
    encode: imageProcessEncodeSchema,
    steps: z.array(imageProcessStepSchema).max(IMAGE_PROCESS_MAX_STEPS),
  })
  .strict();

export const imageProcessRequestSchema = z
  .object({
    /** Pixels per inch to rasterise an SVG at; ignored for raster input. */
    density: z.number().min(1).max(100_000).optional(),
    failOn: z.enum(['none', 'truncated', 'error', 'warning']).optional(),
    inputBase64: base64Schema,
    /** A tighter pixel ceiling than the service default, never a looser one. */
    limitInputPixels: z
      .number()
      .int()
      .min(1)
      .max(IMAGE_PROCESS_MAX_INPUT_PIXELS)
      .optional(),
    /**
     * Outputs are made in order. With `firstUnderBytes` set, the first output
     * at or under that size is returned and the rest are skipped (a size
     * ladder: try big and good, then smaller until it fits).
     */
    firstUnderBytes: z.number().int().min(1).optional(),
    outputs: z
      .array(imageProcessOutputRequestSchema)
      .max(IMAGE_PROCESS_MAX_OUTPUTS),
  })
  .strict();

export type ImageProcessStep = z.infer<typeof imageProcessStepSchema>;
export type ImageProcessEncode = z.infer<typeof imageProcessEncodeSchema>;
export type ImageProcessOutputRequest = z.infer<
  typeof imageProcessOutputRequestSchema
>;
export type ImageProcessRequest = z.infer<typeof imageProcessRequestSchema>;

/** What the decoder read from the input, before any step ran. */
export const imageProcessMetadataSchema = z.object({
  format: z.string().optional(),
  height: z.number().int().optional(),
  orientation: z.number().int().optional(),
  width: z.number().int().optional(),
});

export const imageProcessOutputSchema = z.object({
  channels: z.number().int(),
  dataBase64: z.string(),
  format: z.string(),
  height: z.number().int(),
  width: z.number().int(),
});

export const imageProcessResponseSchema = z.object({
  metadata: imageProcessMetadataSchema,
  /** The libvips version that decoded the image, recorded by callers that prove pixels. */
  decoder: z.string(),
  /** One entry per output made; fewer than requested when `firstUnderBytes` stopped early. */
  outputs: z.array(imageProcessOutputSchema),
});

export type ImageProcessMetadata = z.infer<typeof imageProcessMetadataSchema>;
export type ImageProcessOutput = z.infer<typeof imageProcessOutputSchema>;
export type ImageProcessResponse = z.infer<typeof imageProcessResponseSchema>;

/** Inset each cell after auto-orientation. Round boundaries independently so
 * one pixel of encoder rounding never accumulates across a sheet. */
export function gridCellCrops(
  metadata: ImageProcessMetadata,
  rows: number,
  columns: number,
  inset: number,
): ImageProcessStep[] {
  const rotated = (metadata.orientation ?? 1) >= 5;
  const width = rotated ? metadata.height : metadata.width;
  const height = rotated ? metadata.width : metadata.height;
  if (
    ![rows, columns].every((n) => Number.isInteger(n) && n >= 1 && n <= 10) ||
    !Number.isInteger(inset) ||
    inset < 0 ||
    inset > 50
  )
    throw new Error('Use 1–10 rows and columns and a 0–50 pixel inset');
  const fits = (length: number, count: number) =>
    Math.abs(length - Math.round(length / count) * count) <= 1 &&
    Math.floor(length / count) > 2 * inset;
  if (!width || !height || !fits(width, columns) || !fits(height, rows))
    throw new Error(
      `Cannot split ${width}×${height} into a ${rows}×${columns} grid with ${inset}px inset`,
    );
  return Array.from({ length: rows * columns }, (_, index) => {
    const col = index % columns,
      row = Math.floor(index / columns);
    const left = Math.round((col * width) / columns),
      top = Math.round((row * height) / rows);
    return {
      op: 'extract',
      left: left + inset,
      top: top + inset,
      width: Math.round(((col + 1) * width) / columns) - left - 2 * inset,
      height: Math.round(((row + 1) * height) / rows) - top - 2 * inset,
    };
  });
}
