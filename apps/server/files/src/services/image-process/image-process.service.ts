import {
  type ImageProcessOutput,
  type ImageProcessRequest,
  type ImageProcessResponse,
  type ImageProcessStep,
  imageProcessRequestSchema,
} from '@genfeedai/contracts/api-types/contracts';
import { safeSharp } from '@libs/media/safe-sharp.util';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import sharp, { type Sharp } from 'sharp';

/** Largest input, after base64 decoding. The API's own upload caps are lower. */
export const IMAGE_PROCESS_MAX_INPUT_BYTES = 64 * 1024 * 1024;

/** One encode may not run longer than this; libvips stops the work. */
const ENCODE_TIMEOUT_SECONDS = 30;

function decodeBase64(value: string, label: string): Buffer {
  const bytes = Buffer.from(value, 'base64');
  if (bytes.byteLength === 0) {
    throw new BadRequestException(`${label} is empty`);
  }
  if (bytes.byteLength > IMAGE_PROCESS_MAX_INPUT_BYTES) {
    throw new BadRequestException(`${label} is too large`);
  }
  return bytes;
}

/** The decoded image's own size, which grid steps are measured against. */
interface SourceSize {
  height: number;
  width: number;
}

function applyStep(
  image: Sharp,
  step: ImageProcessStep,
  source: SourceSize,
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
      const cellWidth = Math.floor(source.width / step.columns);
      const cellHeight = Math.floor(source.height / step.rows);
      if (cellWidth < 1 || cellHeight < 1) {
        throw new UnprocessableEntityException('image_too_small_for_grid');
      }
      return image.extract({
        height: cellHeight,
        left: step.column * cellWidth,
        top: step.row * cellHeight,
        width: cellWidth,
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
        { input: decodeBase64(step.inputBase64, 'The SVG overlay') },
      ]);
  }
}

function applyEncode(
  image: Sharp,
  encode: ImageProcessRequest['outputs'][number]['encode'],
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

/**
 * Opens an image for the API. The API process never decodes user bytes: a
 * crafted file that crashes or exhausts a decoder takes down this service's
 * worker, not the one that serves every request. Every open goes through
 * `safeSharp` (pixel ceiling, loader allow-list, SVG from a buffer only).
 */
@Injectable()
@Traced()
export class ImageProcessService {
  parse(body: unknown): ImageProcessRequest {
    const parsed = imageProcessRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    }
    return parsed.data;
  }

  async process(request: ImageProcessRequest): Promise<ImageProcessResponse> {
    const input = decodeBase64(request.inputBase64, 'The image');
    const open = () =>
      safeSharp(input, {
        density: request.density,
        failOn: request.failOn,
        limitInputPixels: request.limitInputPixels,
      });

    let metadata: Awaited<ReturnType<Sharp['metadata']>>;
    try {
      metadata = await open().metadata();
    } catch {
      throw new UnprocessableEntityException('image_unreadable');
    }

    const outputs: ImageProcessOutput[] = [];
    for (const output of request.outputs) {
      let image = open();
      for (const step of output.steps) {
        image = applyStep(image, step, {
          height: metadata.height ?? 0,
          width: metadata.width ?? 0,
        });
      }
      try {
        const { data, info } = await applyEncode(image, output.encode)
          .timeout({ seconds: ENCODE_TIMEOUT_SECONDS })
          .toBuffer({ resolveWithObject: true });
        outputs.push({
          channels: info.channels,
          dataBase64: data.toString('base64'),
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
      } catch {
        throw new UnprocessableEntityException('image_unprocessable');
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
}
