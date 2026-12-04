import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';
import sharp from 'sharp';

export interface SplitImageResult {
  index: number;
  buffer: Buffer;
  width: number;
  height: number;
}

const SPLIT_CROP_CONCURRENCY = 4;

@Injectable()
export class ImagesSplitService {
  constructor(private readonly loggerService: LoggerService) {}

  /**
   * Split a contact sheet image into individual frames based on grid dimensions.
   *
   * @param buffer - Source image buffer
   * @param gridRows - Number of rows in the grid (2-4)
   * @param gridCols - Number of columns in the grid (2-4)
   * @param borderInset - Pixels to crop inward from each cell edge to remove borders (default: 10)
   * @returns Array of frame buffers with metadata
   */
  public async splitImage(
    buffer: Buffer,
    gridRows: number,
    gridCols: number,
    borderInset = 10,
  ): Promise<SplitImageResult[]> {
    const metadata = await sharp(buffer).metadata();

    if (!metadata.width || !metadata.height) {
      throw new Error('Unable to read image dimensions');
    }

    const cellWidth = Math.floor(metadata.width / gridCols);
    const cellHeight = Math.floor(metadata.height / gridRows);

    // Validate that border inset doesn't exceed half the cell dimensions
    const maxInset = Math.min(cellWidth / 2, cellHeight / 2) - 1;
    const safeInset = Math.min(borderInset, maxInset);

    this.loggerService.log(
      `Splitting ${metadata.width}x${metadata.height} image into ${gridRows}x${gridCols} grid`,
      'ImagesSplitService',
    );
    this.loggerService.log(
      `Cell size: ${cellWidth}x${cellHeight}, border inset: ${safeInset}px`,
      'ImagesSplitService',
    );

    const totalCells = gridRows * gridCols;
    const cells: Array<{
      height: number;
      index: number;
      left: number;
      top: number;
      width: number;
    }> = [];

    for (let row = 0; row < gridRows; row++) {
      for (let col = 0; col < gridCols; col++) {
        cells.push({
          height: cellHeight - safeInset * 2,
          index: row * gridCols + col,
          left: col * cellWidth + safeInset,
          top: row * cellHeight + safeInset,
          width: cellWidth - safeInset * 2,
        });
      }
    }

    const frames: SplitImageResult[] = [];

    for (let start = 0; start < cells.length; start += SPLIT_CROP_CONCURRENCY) {
      const batch = cells.slice(start, start + SPLIT_CROP_CONCURRENCY);
      const batchFrames = await Promise.all(
        batch.map(async ({ height, index, left, top, width }) => {
          try {
            const frameBuffer = await sharp(buffer)
              .extract({ height, left, top, width })
              .jpeg({ quality: 95 })
              .toBuffer();

            this.loggerService.log(
              `Extracted frame ${index + 1}/${totalCells} (${width}x${height})`,
              'ImagesSplitService',
            );

            return {
              buffer: frameBuffer,
              height,
              index,
              width,
            };
          } catch (error: unknown) {
            this.loggerService.error(
              `Failed to extract frame ${index + 1}`,
              error instanceof Error ? error.stack : String(error),
              'ImagesSplitService',
            );
            throw error instanceof Error ? error : new Error(String(error));
          }
        }),
      );
      frames.push(...batchFrames);
    }

    this.loggerService.log(
      `Successfully split image into ${frames.length} frames`,
      'ImagesSplitService',
    );

    return frames;
  }
}
