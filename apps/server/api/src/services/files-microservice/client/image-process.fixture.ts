import {
  type ImageProcessOutputRequest,
  type ImageProcessRequest,
  type ImageProcessStep,
  imageProcessRequestSchema,
} from '@genfeedai/contracts/api-types/contracts';
import sharp, { type Sharp } from 'sharp';
import type {
  FilesClientService,
  ProcessedImage,
} from './files-client.service';

/**
 * A stand-in for the files service's image endpoint, for specs only. It runs
 * the same closed vocabulary with real sharp, so a spec can assert on real
 * pixels without the API ever decoding an image in production code. A file
 * sharp cannot read fails with a 422, like the real endpoint.
 */
function applyStep(
  image: Sharp,
  step: ImageProcessStep,
  source: { height: number; width: number },
): Sharp {
  switch (step.op) {
    case 'rotate':
      return image.rotate();
    case 'resize':
      return image.resize({
        fit: step.fit,
        height: step.height,
        kernel: step.kernel,
        width: step.width,
        withoutEnlargement: step.withoutEnlargement,
      });
    case 'extract':
      return image.extract({
        height: step.height,
        left: step.left,
        top: step.top,
        width: step.width,
      });
    case 'extractCell': {
      const width = Math.floor(source.width / step.columns);
      const height = Math.floor(source.height / step.rows);
      return image.extract({
        height,
        left: step.column * width,
        top: step.row * height,
        width,
      });
    }
    case 'flatten':
      return image.flatten({ background: step.background });
    case 'grayscale':
      return image.grayscale();
    case 'srgb':
      return image.toColourspace('srgb');
    case 'ensureAlpha':
      return image.ensureAlpha();
    case 'removeAlpha':
      return image.removeAlpha();
    case 'compositeSvg':
      return image.composite([
        { input: Buffer.from(step.inputBase64, 'base64') },
      ]);
  }
}

function applyEncode(
  image: Sharp,
  encode: ImageProcessOutputRequest['encode'],
): Sharp {
  switch (encode.format) {
    case 'png':
      return image.png({ compressionLevel: encode.compressionLevel });
    case 'jpeg':
      return image.jpeg({ mozjpeg: encode.mozjpeg, quality: encode.quality });
    case 'webp':
      return image.webp({ quality: encode.quality });
    case 'raw':
      return image.raw();
  }
}

export async function fakeProcessImage(
  input: Buffer,
  request: Omit<ImageProcessRequest, 'inputBase64'>,
): Promise<ProcessedImage> {
  // The real endpoint refuses a request outside the contract with a 400, so a
  // spec that sends one fails here too instead of passing on a looser stand-in.
  const contract = imageProcessRequestSchema.safeParse({
    ...request,
    inputBase64: input.toString('base64') || 'AA==',
  });
  if (!contract.success) {
    throw Object.assign(new Error(contract.error.message), {
      response: { status: 400 },
    });
  }
  const open = () =>
    sharp(input, {
      density: request.density,
      failOn: request.failOn ?? 'warning',
      limitInputPixels: request.limitInputPixels ?? 100_000_000,
    });
  let metadata: Awaited<ReturnType<Sharp['metadata']>>;
  try {
    metadata = await open().metadata();
  } catch {
    throw Object.assign(new Error('image_unreadable'), {
      response: { status: 422 },
    });
  }

  const outputs: ProcessedImage['outputs'] = [];
  for (const output of request.outputs) {
    let image = open();
    for (const step of output.steps) {
      image = applyStep(image, step, {
        height: metadata.height ?? 0,
        width: metadata.width ?? 0,
      });
    }
    const { data, info } = await applyEncode(image, output.encode).toBuffer({
      resolveWithObject: true,
    });
    outputs.push({
      channels: info.channels,
      data,
      format: info.format,
      height: info.height,
      width: info.width,
    });
    if (
      request.firstUnderBytes !== undefined &&
      data.byteLength <= request.firstUnderBytes
    ) {
      break;
    }
  }

  return {
    decoder: `sharp/libvips-${sharp.versions.vips}`,
    metadata: {
      format: metadata.format,
      height: metadata.height,
      orientation: metadata.orientation,
      width: metadata.width,
    },
    outputs,
  };
}

/** A files client for specs whose only job is to decode images, with real sharp behind it. */
export const fakeFilesClient = {
  processImage: fakeProcessImage,
} as unknown as FilesClientService;
