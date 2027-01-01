import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { traced } from '@libs/tracing/traced';

const COLUMNS = 32;
const ROWS = 64;
/** A band is at least this many of the 64 rows, and less than half of them. */
const MIN_BAND_ROWS = 4;
/** How far the colour jumps, nearly all the way across, where a band begins. */
const MIN_EDGE = 60;
/** How little neighbouring points of an empty band differ. */
const MAX_TEXTURE = 24;

/**
 * Whether the picture stops before the top or bottom of its frame and leaves an
 * empty band there, which image models do now and then although the prompt
 * forbids it. Such a band is smooth and starts at a hard line across the whole
 * width. A floor, a wall or a night sky has texture or a softer edge.
 */
export const hasEmptyBand = traced(
  'hasEmptyBand',
  async (
    files: Pick<FilesClientService, 'processImage'>,
    picture: Buffer,
  ): Promise<boolean> => {
    const { outputs } = await files.processImage(picture, {
      outputs: [
        {
          encode: { format: 'raw' },
          steps: [
            { op: 'resize', width: COLUMNS, height: ROWS, fit: 'fill' },
            { op: 'srgb' },
            { op: 'removeAlpha' },
          ],
        },
      ],
    });
    const { channels, data } = outputs[0];
    const difference = (
      row: number,
      column: number,
      toRow: number,
      to: number,
    ) =>
      Math.max(
        ...Array.from({ length: channels }, (_, channel) =>
          Math.abs(
            data[(row * COLUMNS + column) * channels + channel] -
              data[(toRow * COLUMNS + to) * channels + channel],
          ),
        ),
      );
    const columns = Array.from({ length: COLUMNS }, (_, column) => column);
    const isEdge = (row: number, next: number) =>
      columns.filter(
        (column) => difference(row, column, next, column) > MIN_EDGE,
      ).length >=
      COLUMNS * 0.85;
    const isSmooth = (row: number, next: number) =>
      columns.every(
        (column) =>
          difference(row, column, next, column) <= MAX_TEXTURE &&
          (column === 0 ||
            difference(row, column, row, column - 1) <= MAX_TEXTURE),
      );
    // Walk inwards from each edge of the frame for as long as it stays empty. The
    // row in which the band ends is a blend of both sides, so look past it.
    return [
      { first: 0, step: 1 },
      { first: ROWS - 1, step: -1 },
    ].some(({ first, step }) => {
      let rows = 1;
      while (
        rows < ROWS / 2 &&
        isSmooth(first + (rows - 1) * step, first + rows * step)
      )
        rows += 1;
      const last = first + (rows - 1) * step;
      return (
        rows >= MIN_BAND_ROWS &&
        rows < ROWS / 2 &&
        isEdge(last, last + 2 * step)
      );
    });
  },
);
