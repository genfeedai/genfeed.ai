import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { MetadataExtension } from '@genfeedai/contracts';
import {
  gridCellCrops,
  IMAGE_PROCESS_MAX_OUTPUTS,
  type ImageProcessEncode,
} from '@genfeedai/contracts/api-types/contracts/image-process.contract';
import type { ExecutableNode } from '@genfeedai/workflows/engine';

/** Yield one batch at a time so a large sheet never holds all encoded cells in memory. */
export async function* renderGridCells(
  files: Pick<FilesClientService, 'processImage'>,
  bytes: Buffer,
  config: ExecutableNode['config'],
) {
  const limitInputPixels = 50_000_000;
  const { metadata } = await files.processImage(bytes, {
    limitInputPixels,
    outputs: [],
  });
  const {
    gridRows = 3,
    gridCols = 3,
    borderInset = 0,
    outputFormat = 'png',
    quality = 95,
  } = config;
  const crops = gridCellCrops(
    metadata,
    Number(gridRows),
    Number(gridCols),
    Number(borderInset),
  );
  const encode: ImageProcessEncode =
    outputFormat === 'jpg'
      ? { format: 'jpeg', quality: Number(quality) }
      : outputFormat === 'webp'
        ? { format: 'webp', quality: Number(quality) }
        : { format: 'png' };
  const extension =
    encode.format === 'jpeg'
      ? MetadataExtension.JPG
      : encode.format === 'webp'
        ? MetadataExtension.WEBP
        : MetadataExtension.PNG;

  for (
    let offset = 0;
    offset < crops.length;
    offset += IMAGE_PROCESS_MAX_OUTPUTS
  ) {
    const batch = crops.slice(offset, offset + IMAGE_PROCESS_MAX_OUTPUTS);
    const { outputs } = await files.processImage(bytes, {
      limitInputPixels,
      outputs: batch.map((crop) => ({
        encode,
        steps: [{ op: 'rotate' }, crop],
      })),
    });
    if (outputs.length !== batch.length)
      throw new Error('Incomplete grid split');
    for (const output of outputs) {
      yield { output, extension, contentType: `image/${encode.format}` };
    }
  }
}
