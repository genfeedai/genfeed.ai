import {
  MODELS3D_GRID_CENTER_INDEX,
  MODELS3D_GRID_SIZE,
} from '@api/endpoints/v1/models3d/models3d.constants';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { ImageProcessOutputRequest } from '@genfeedai/contracts/api-types/contracts';
import { traced } from '@libs/tracing/traced';

export interface GridTile {
  data: Buffer;
  index: number;
}

/** Only what this util needs of the files client. */
export type GridTilesFiles = Pick<FilesClientService, 'processImage'>;

/** Indexes of the views kept, row by row: every cell but the centre. */
const OUTER_INDEXES: number[] = Array.from(
  { length: MODELS3D_GRID_SIZE * MODELS3D_GRID_SIZE },
  (_unused, index) => index,
).filter((index) => index !== MODELS3D_GRID_CENTER_INDEX);

/**
 * Crops a square 3x3 angle sheet into its eight outer views. The centre cell
 * repeats the source photo, which the build already receives, so it is dropped.
 * The files service opens the sheet; this process never decodes it.
 */
export const cropAngleSheet = traced(
  'cropAngleSheet',
  async (sheet: Buffer, files: GridTilesFiles): Promise<GridTile[]> => {
    const outputs: ImageProcessOutputRequest[] = OUTER_INDEXES.map((index) => ({
      encode: { format: 'png' },
      steps: [
        {
          column: index % MODELS3D_GRID_SIZE,
          columns: MODELS3D_GRID_SIZE,
          op: 'extractCell',
          row: Math.floor(index / MODELS3D_GRID_SIZE),
          rows: MODELS3D_GRID_SIZE,
        },
      ],
    }));

    const processed = await files.processImage(sheet, { outputs });
    if (!processed.metadata.width || !processed.metadata.height) {
      throw new Error('The angle sheet has no readable dimensions');
    }
    if (processed.outputs.length !== OUTER_INDEXES.length) {
      throw new Error('The angle sheet could not be cropped into its views');
    }

    return OUTER_INDEXES.map((index, position) => ({
      data: processed.outputs[position].data,
      index,
    }));
  },
);
