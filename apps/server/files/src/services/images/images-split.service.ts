import { LoggerService } from '@libs/logger/logger.service';
import { safeSharp } from '@libs/media/safe-sharp.util';
import { Injectable } from '@nestjs/common';

export interface SplitImageResult {
  index: number;
  row: number;
  col: number;
  buffer: Buffer;
  width: number;
  height: number;
  size: number;
}

export interface UploadedSplitImageResult {
  index: number;
  row: number;
  col: number;
  s3Key: string;
  url: string;
  width: number;
  height: number;
  size: number;
}

interface GridCell {
  col: number;
  height: number;
  index: number;
  left: number;
  row: number;
  top: number;
  width: number;
}

const SPLIT_CROP_CONCURRENCY = 4;

@Injectable()
export class ImagesSplitService {
  constructor(private readonly loggerService: LoggerService) {}

  private async computeGridCells(
    buffer: Buffer,
    gridRows: number,
    gridCols: number,
    borderInset: number,
  ): Promise<GridCell[]> {
    const metadata = await safeSharp(buffer).metadata();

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

    const cells: GridCell[] = [];

    for (let row = 0; row < gridRows; row++) {
      for (let col = 0; col < gridCols; col++) {
        cells.push({
          col,
          height: cellHeight - safeInset * 2,
          index: row * gridCols + col,
          left: col * cellWidth + safeInset,
          row,
          top: row * cellHeight + safeInset,
          width: cellWidth - safeInset * 2,
        });
      }
    }

    return cells;
  }

  private async extractCell(
    buffer: Buffer,
    cell: GridCell,
    totalCells: number,
  ): Promise<SplitImageResult> {
    const { col, height, index, left, row, top, width } = cell;
    try {
      const frameBuffer = await safeSharp(buffer)
        .extract({ height, left, top, width })
        .jpeg({ quality: 95 })
        .toBuffer();

      this.loggerService.log(
        `Extracted frame ${index + 1}/${totalCells} (${width}x${height})`,
        'ImagesSplitService',
      );

      return {
        buffer: frameBuffer,
        col,
        height,
        index,
        row,
        size: frameBuffer.length,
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
  }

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
    const cells = await this.computeGridCells(
      buffer,
      gridRows,
      gridCols,
      borderInset,
    );
    const totalCells = cells.length;
    const frames: SplitImageResult[] = [];

    for (let start = 0; start < cells.length; start += SPLIT_CROP_CONCURRENCY) {
      const batch = cells.slice(start, start + SPLIT_CROP_CONCURRENCY);
      const batchFrames = await Promise.all(
        batch.map((cell) => this.extractCell(buffer, cell, totalCells)),
      );
      frames.push(...batchFrames);
    }

    this.loggerService.log(
      `Successfully split image into ${frames.length} frames`,
      'ImagesSplitService',
    );

    return frames;
  }

  /**
   * Split a contact sheet and upload each cropped JPEG directly to storage in a
   * single Sharp pass per frame with bounded concurrency, avoiding base64 JSON
   * bounce-back and re-encoding.
   */
  public async splitImageAndUpload(
    buffer: Buffer,
    gridRows: number,
    gridCols: number,
    borderInset = 10,
    uploadFrame: (
      frame: SplitImageResult,
    ) => Promise<{ s3Key: string; url: string }>,
    cleanupUploaded?: (s3Keys: string[]) => Promise<void>,
  ): Promise<UploadedSplitImageResult[]> {
    const cells = await this.computeGridCells(
      buffer,
      gridRows,
      gridCols,
      borderInset,
    );
    const totalCells = cells.length;
    const uploadedFrames: UploadedSplitImageResult[] = [];
    const uploadedKeys: string[] = [];

    try {
      for (
        let start = 0;
        start < cells.length;
        start += SPLIT_CROP_CONCURRENCY
      ) {
        const batch = cells.slice(start, start + SPLIT_CROP_CONCURRENCY);
        const batchResults = await Promise.all(
          batch.map(async (cell) => {
            const frame = await this.extractCell(buffer, cell, totalCells);
            const { s3Key, url } = await uploadFrame(frame);
            uploadedKeys.push(s3Key);
            return {
              col: frame.col,
              height: frame.height,
              index: frame.index,
              row: frame.row,
              s3Key,
              size: frame.size,
              url,
              width: frame.width,
            };
          }),
        );
        uploadedFrames.push(...batchResults);
      }
    } catch (error: unknown) {
      if (cleanupUploaded && uploadedKeys.length > 0) {
        await cleanupUploaded(uploadedKeys).catch(() => undefined);
      }
      throw error;
    }

    this.loggerService.log(
      `Successfully split and uploaded ${uploadedFrames.length} frames`,
      'ImagesSplitService',
    );

    return uploadedFrames;
  }
}
