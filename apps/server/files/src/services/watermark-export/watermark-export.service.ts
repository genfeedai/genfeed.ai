import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { freemem, totalmem } from 'node:os';
import path from 'node:path';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { S3Service } from '@files/services/s3/s3.service';
import {
  overlayTitle,
  type TitledImage,
} from '@files/services/thumbnails/thumbnail-title-overlay.util';
import { isCloudDeployment } from '@genfeedai/config';
import type {
  IWatermarkExportRequest,
  IWatermarkExportResult,
  IWatermarkLayer,
  WatermarkPosition,
} from '@genfeedai/contracts/interfaces';
import { assertSafeObjectKey, type StorageProvider } from '@genfeedai/storage';
import { safeSharp } from '@libs/media/safe-sharp.util';
import { assertStoredObjectKey } from '@libs/security/stored-object-key';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { OverlayOptions } from 'sharp';

const XML_SPECIAL_CHARS_PATTERN = /[&<>"']/g;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

const POSITIONS = new Set([
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
]);
const MAX_PIXELS = 40_000_000;
const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024;
// The files task has 2 GB: a libx264 encode of a large source gets the
// container OOM-killed (SIGKILL, no error from ffmpeg), which left every
// such video without a preview. Reject sources the task cannot encode,
// and raise these together with the task memory.
const MAX_VIDEO_BYTES = 512 * 1024 * 1024;
const MAX_VIDEO_PIXELS = 2560 * 1440;
const MAX_TITLE_CHARS = 120;
/** Narrower stills have no room for a readable title. */
const MIN_TITLE_WIDTH = 64;
/** Mean brightness (0-255) from which the area under a mark counts as light. */
const LIGHT_BACKGROUND_BRIGHTNESS = 140;
const OPPOSITE_EDGE: Record<WatermarkPosition, WatermarkPosition> = {
  'bottom-left': 'top-left',
  'bottom-right': 'top-right',
  'top-left': 'bottom-left',
  'top-right': 'bottom-right',
};

/** Moves a mark on the title's edge to the other one, on the same side. */
function clearOfTitle(
  layer: IWatermarkLayer,
  titleEdge: TitledImage['edge'],
): IWatermarkLayer {
  return titleEdge && layer.position.startsWith(titleEdge)
    ? { ...layer, position: OPPOSITE_EDGE[layer.position] }
    : layer;
}

const invalid = (message: string) => new BadRequestException(message);

/** Printable on one line: no control characters, something besides spaces. */
function isPrintableText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= maxLength &&
    Array.from(value).every((character) => character.charCodeAt(0) >= 32)
  );
}

function escapeXml(value: string): string {
  return value.replace(
    XML_SPECIAL_CHARS_PATTERN,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&apos;',
      })[character] ?? character,
  );
}

@Injectable()
export class WatermarkExportService {
  private readonly logger = new Logger(WatermarkExportService.name);
  private activeRenders = 0;
  constructor(
    @Inject('STORAGE_PROVIDER') private readonly storage: StorageProvider,
    private readonly ffmpeg: FFmpegService,
    private readonly s3: S3Service,
  ) {}

  async render(
    request: IWatermarkExportRequest,
  ): Promise<IWatermarkExportResult> {
    // A stored copy needs no render slot, no source download and no encode.
    this.validate(request);
    const cached = await this.findCached(request);
    if (cached) return cached;
    if (this.activeRenders >= 2)
      throw new HttpException(
        'Watermark rendering is busy. Try again shortly.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    this.activeRenders += 1;
    try {
      return await this.renderFile(request);
    } finally {
      this.activeRenders -= 1;
    }
  }

  private requestedStorageKey(request: IWatermarkExportRequest): string | null {
    if (!request.cacheKey) return null;
    const digest = createHash('sha256')
      .update(
        JSON.stringify({
          version: 2,
          category: request.category,
          cacheKey: request.cacheKey,
        }),
      )
      .digest('hex');
    return `exports/watermarked/${digest}.${request.category === 'images' ? 'png' : 'mp4'}`;
  }

  private async findCached(
    request: IWatermarkExportRequest,
  ): Promise<IWatermarkExportResult | null> {
    const storageKey = this.requestedStorageKey(request);
    if (!storageKey || !(await this.storage.exists(storageKey))) return null;
    return { storageKey, url: this.storage.getUrl(storageKey) };
  }

  private async renderFile(
    request: IWatermarkExportRequest,
  ): Promise<IWatermarkExportResult> {
    await mkdir(FILES_TMP_ROOT, { recursive: true });
    const directory = await mkdtemp(path.join(FILES_TMP_ROOT, 'watermark-'));
    try {
      const input = path.join(
        directory,
        request.category === 'images' ? 'input.png' : 'input.mp4',
      );
      const isVideo = request.category === 'videos';
      await this.downloadStoredSource(
        request.storageKey,
        input,
        isVideo ? MAX_VIDEO_BYTES : MAX_DOWNLOAD_BYTES,
      );
      const inputBytes = (await stat(input)).size;
      if (inputBytes > MAX_DOWNLOAD_BYTES)
        throw invalid('Media exceeds the 1 GB export limit');
      if (isVideo && inputBytes > MAX_VIDEO_BYTES)
        throw invalid('Video exceeds the export size limit');
      let width: number;
      let height: number;
      if (request.category === 'images') {
        const metadata = await safeSharp(input, {
          limitInputPixels: MAX_PIXELS,
        }).metadata();
        if ((metadata.pages ?? 1) > 1)
          throw invalid(
            'Animated images are not supported for watermarked exports',
          );
        const rotated = [5, 6, 7, 8].includes(metadata.orientation ?? 1);
        width = (rotated ? metadata.height : metadata.width) ?? 0;
        height = (rotated ? metadata.width : metadata.height) ?? 0;
      } else {
        const metadata = await this.ffmpeg.getVideoMetadata(input);
        const video = metadata.streams?.find(
          (stream) => stream.codec_type === 'video',
        );
        width = video?.width ?? 0;
        height = video?.height ?? 0;
        const rotation = Number(
          video?.tags?.rotate ??
            video?.side_data_list?.find((data) => 'rotation' in data)
              ?.rotation ??
            0,
        );
        if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
      }
      if (width < 16 || height < 16 || width * height > MAX_PIXELS)
        throw invalid('Unsupported media dimensions');
      if (isVideo && width * height > MAX_VIDEO_PIXELS)
        throw invalid('Video resolution exceeds the export limit');
      if (request.title && width < MIN_TITLE_WIDTH)
        throw invalid('The image is too narrow for a title');
      const digest = createHash('sha256').update(
        JSON.stringify({
          version: 1,
          category: request.category,
          layers: request.layers,
          title: request.title,
        }),
      );
      for await (const chunk of createReadStream(input)) digest.update(chunk);
      // The title goes under the marks, so a mark is matched to what it covers.
      const titled = request.title
        ? await overlayTitle(
            await safeSharp(input, { limitInputPixels: MAX_PIXELS })
              .rotate()
              .png()
              .toBuffer(),
            request.title.text,
            request.title.style,
          )
        : undefined;
      const still = isVideo ? undefined : (titled?.image ?? input);
      const overlays: OverlayOptions[] = [];
      const overlayPaths: string[] = [];
      for (const [index, layer] of request.layers.entries()) {
        const placed = await this.placeLayer(
          clearOfTitle(layer, titled?.edge),
          width,
          height,
          directory,
          index,
          still,
        );
        digest.update(placed.overlay);
        overlays.push(placed.options);
        const overlayPath = path.join(directory, `overlay-${index}.png`);
        await safeSharp(placed.overlay).toFile(overlayPath);
        overlayPaths.push(overlayPath);
      }
      const extension = request.category === 'images' ? 'png' : 'mp4';
      const storageKey =
        this.requestedStorageKey(request) ??
        `exports/watermarked/${digest.digest('hex')}.${extension}`;
      if (await this.storage.exists(storageKey))
        return { storageKey, url: this.storage.getUrl(storageKey) };
      const output = path.join(directory, `output.${extension}`);
      if (still !== undefined) {
        await safeSharp(still, { limitInputPixels: MAX_PIXELS })
          .rotate()
          .composite(overlays)
          .png()
          .toFile(output);
      } else {
        await this.renderVideo(
          input,
          output,
          overlays,
          overlayPaths,
          width,
          height,
          inputBytes,
        );
      }
      const storedKey = await this.storage.uploadFromFile(
        storageKey,
        output,
        FILES_TMP_ROOT,
        request.category === 'images' ? 'image/png' : 'video/mp4',
      );
      return { storageKey: storedKey, url: this.storage.getUrl(storedKey) };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  /**
   * Places a layer, and on a still swaps in the logo drawn for light
   * backgrounds when the picture is light where the mark sits.
   */
  private async placeLayer(
    layer: IWatermarkLayer,
    width: number,
    height: number,
    directory: string,
    index: number,
    still?: Buffer | string,
  ): Promise<{ options: OverlayOptions; overlay: Buffer }> {
    const placed = await this.positionLayer(
      layer,
      width,
      height,
      directory,
      index,
    );
    if (
      !still ||
      !layer.lightLogoStorageKey ||
      !(await this.isLightUnder(still, placed, width, height))
    )
      return placed;
    return this.positionLayer(
      { ...layer, logoStorageKey: layer.lightLogoStorageKey },
      width,
      height,
      directory,
      index,
    );
  }

  private async isLightUnder(
    still: Buffer | string,
    placed: { options: OverlayOptions; overlay: Buffer },
    width: number,
    height: number,
  ): Promise<boolean> {
    const overlay = await safeSharp(placed.overlay).metadata();
    const left = Math.min(placed.options.left ?? 0, width - 1);
    const top = Math.min(placed.options.top ?? 0, height - 1);
    const region = await safeSharp(still, { limitInputPixels: MAX_PIXELS })
      .rotate()
      .extract({
        height: Math.min(overlay.height ?? 1, height - top),
        left,
        top,
        width: Math.min(overlay.width ?? 1, width - left),
      })
      .flatten({ background: '#ffffff' })
      .toColourspace('b-w')
      .raw()
      .toBuffer();
    const total = region.reduce((sum, value) => sum + value, 0);
    return total / region.length >= LIGHT_BACKGROUND_BRIGHTNESS;
  }

  /** Renders a layer and works out where it sits: corner, then inset. */
  private async positionLayer(
    layer: IWatermarkLayer,
    width: number,
    height: number,
    directory: string,
    index: number,
  ): Promise<{ options: OverlayOptions; overlay: Buffer }> {
    const overlay = await this.createOverlay(
      layer,
      width,
      height,
      directory,
      index,
    );
    const metadata = await safeSharp(overlay).metadata();
    const margin = Math.max(2, Math.round(Math.min(width, height) * 0.025));
    const insetX =
      layer.insetXRatio === undefined
        ? margin
        : Math.round(width * layer.insetXRatio);
    const insetY =
      layer.insetYRatio === undefined
        ? margin
        : Math.round(width * layer.insetYRatio);
    const left = Math.max(
      0,
      layer.position.endsWith('right')
        ? width - (metadata.width ?? 0) - insetX
        : insetX,
    );
    const top = Math.max(
      0,
      layer.position.startsWith('bottom')
        ? height - (metadata.height ?? 0) - insetY
        : insetY,
    );
    return { options: { input: overlay, left, top }, overlay };
  }

  /**
   * Lays the layers over a still image the caller already holds, such as a
   * video cover, and returns the new image. Nothing is stored: the caller
   * decides where the result goes. Same sizing and placement as an export.
   */
  async applyToImage(
    image: Buffer,
    layers: IWatermarkLayer[],
  ): Promise<Buffer> {
    this.validateLayers(layers);
    const { height = 0, width = 0 } = await safeSharp(image, {
      limitInputPixels: MAX_PIXELS,
    }).metadata();
    if (width < 16 || height < 16)
      throw invalid('Unsupported media dimensions');
    await mkdir(FILES_TMP_ROOT, { recursive: true });
    const directory = await mkdtemp(path.join(FILES_TMP_ROOT, 'watermark-'));
    try {
      const overlays: OverlayOptions[] = [];
      for (const [index, layer] of layers.entries()) {
        const placed = await this.placeLayer(
          layer,
          width,
          height,
          directory,
          index,
          image,
        );
        overlays.push(placed.options);
      }
      return await safeSharp(image, { limitInputPixels: MAX_PIXELS })
        .composite(overlays)
        .toBuffer();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  private async renderVideo(
    input: string,
    output: string,
    overlays: OverlayOptions[],
    overlayPaths: string[],
    width: number,
    height: number,
    inputBytes: number,
  ): Promise<void> {
    const filters = overlays.map(
      (overlay, index) =>
        `${index === 0 ? '[0:v]' : `[v${index}]`}[${index + 1}:v]overlay=${overlay.left}:${overlay.top}:eof_action=repeat[v${index + 1}]`,
    );
    const result = await this.ffmpeg.executeFFmpegCapture([
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      '-i',
      input,
      ...overlayPaths.flatMap((overlayPath) => ['-i', overlayPath]),
      '-filter_complex',
      `${filters.join(';')};[v${overlays.length}]pad=ceil(iw/2)*2:ceil(ih/2)*2[output]`,
      '-map',
      '[output]',
      '-map',
      '0:a?',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      '-map_metadata',
      '-1',
      '-y',
      output,
    ]);
    if (result.code === null) {
      // A signal exit with no ffmpeg message is almost always the
      // container OOM killer; say so, with what it was encoding.
      this.logger.error(
        `ffmpeg was killed by a signal while watermarking (likely out of memory): ${inputBytes} bytes, ${width}x${height}, ${Math.round(freemem() / 1048576)} of ${Math.round(totalmem() / 1048576)} MB host memory free`,
      );
      throw new InternalServerErrorException(
        'Watermarked video rendering was killed (likely out of memory)',
      );
    }
    if (result.code !== 0)
      throw new InternalServerErrorException(
        'Watermarked video rendering failed',
      );
  }

  private async downloadStoredSource(
    key: string,
    target: string,
    maxBytes = MAX_DOWNLOAD_BYTES,
  ): Promise<void> {
    if (isCloudDeployment()) {
      const url = await this.s3.getPresignedDownloadUrlForStoredKey(key, 300);
      await this.s3.downloadFromUrl(url, target, maxBytes);
    } else await this.storage.download(key, target, FILES_TMP_ROOT);
  }

  private validateStoredSource(key: string): void {
    if (isCloudDeployment()) assertStoredObjectKey(key, invalid);
    else assertSafeObjectKey(key, invalid);
  }

  private validate(request: IWatermarkExportRequest): void {
    if (!request || !['images', 'videos'].includes(request.category))
      throw invalid('Expected an image or video export');
    if (
      request.cacheKey !== undefined &&
      !SHA256_HEX_PATTERN.test(request.cacheKey)
    )
      throw invalid('Invalid export cache key');
    this.validateStoredSource(request.storageKey);
    this.validateTitle(request);
    // A title alone is a complete export; without one there must be a layer.
    if (!request.title || request.layers?.length !== 0)
      this.validateLayers(request.layers);
  }

  private validateTitle({ category, title }: IWatermarkExportRequest): void {
    if (title === undefined) return;
    if (category !== 'images')
      throw invalid('A title can only be laid over an image');
    if (!isPrintableText(title?.text, MAX_TITLE_CHARS))
      throw invalid('A title must contain 1–120 printable characters');
  }

  private validateLayers(layers: IWatermarkLayer[]): void {
    if (!Array.isArray(layers) || layers.length < 1 || layers.length > 2)
      throw invalid('Expected one or two watermark layers');
    for (const layer of layers) {
      if (
        !layer ||
        !POSITIONS.has(layer.position) ||
        !Number.isFinite(layer.opacity) ||
        layer.opacity < 0.05 ||
        layer.opacity > 1
      )
        throw invalid('Invalid watermark position or opacity');
      if (layer.text !== undefined && !isPrintableText(layer.text, 120))
        throw invalid('Watermark text must contain 1–120 printable characters');
      if (!layer.text && !layer.logoStorageKey)
        throw invalid('A watermark needs text or a logo');
      if (layer.logoStorageKey) this.validateStoredSource(layer.logoStorageKey);
      if (layer.lightLogoStorageKey)
        this.validateStoredSource(layer.lightLogoStorageKey);
      for (const [name, value, min, max] of [
        ['size', layer.sizeRatio, 0.01, 0.5],
        ['horizontal inset', layer.insetXRatio, 0, 0.5],
        ['vertical inset', layer.insetYRatio, 0, 0.5],
      ] as const) {
        if (
          value !== undefined &&
          (!Number.isFinite(value) || value < min || value > max)
        )
          throw invalid(`Invalid watermark ${name}`);
      }
    }
  }

  private async createOverlay(
    layer: IWatermarkLayer,
    width: number,
    height: number,
    directory: string,
    index: number,
  ): Promise<Buffer> {
    // A brand that fixes the mark size gets exactly that width; the height then
    // follows the logo, within the canvas.
    const hasFixedSize = layer.sizeRatio !== undefined;
    const maxWidth = Math.max(1, Math.floor(width * (layer.sizeRatio ?? 0.3)));
    const maxHeight = Math.max(
      1,
      Math.floor(hasFixedSize ? height * 0.5 : height * 0.12),
    );
    const parts: Buffer[] = [];
    if (layer.logoStorageKey) {
      const logo = path.join(directory, `logo-${index}.png`);
      if (
        !isCloudDeployment() &&
        !(await this.storage.exists(layer.logoStorageKey))
      )
        throw invalid('Upload the brand watermark logo before exporting');
      await this.downloadStoredSource(layer.logoStorageKey, logo);
      if ((await stat(logo)).size > 20 * 1024 * 1024)
        throw invalid('Watermark logo exceeds 20 MB');
      const metadata = await safeSharp(logo, {
        limitInputPixels: MAX_PIXELS,
      }).metadata();
      if (
        !['png', 'jpeg', 'webp'].includes(metadata.format ?? '') ||
        (metadata.pages ?? 1) > 1
      )
        throw invalid(
          'Watermark logos must be still PNG, JPEG, or WebP images',
        );
      parts.push(
        await safeSharp(logo, { limitInputPixels: MAX_PIXELS })
          .rotate()
          .resize(
            maxWidth,
            Math.max(1, Math.floor(maxHeight * (layer.text ? 0.65 : 1))),
            { fit: 'inside' },
          )
          .ensureAlpha()
          .png()
          .toBuffer(),
      );
    }
    if (layer.text) {
      const text = layer.text.trim();
      const fontSize = Math.max(
        1,
        Math.min(
          height * 0.022,
          maxWidth / Math.max(1, Array.from(text).length * 0.7),
        ),
      );
      const textHeight = Math.max(1, Math.ceil(fontSize * 1.8));
      parts.push(
        await safeSharp(
          Buffer.from(
            `<svg xmlns="http://www.w3.org/2000/svg" width="${maxWidth}" height="${textHeight}"><text x="50%" y="65%" text-anchor="middle" font-family="sans-serif" font-weight="600" font-size="${fontSize}" fill="white" stroke="black" stroke-width="${fontSize * 0.04}" paint-order="stroke">${escapeXml(text)}</text></svg>`,
          ),
        )
          .png()
          .toBuffer(),
      );
    }
    let combinedHeight = 0;
    const composites: OverlayOptions[] = [];
    for (const part of parts) {
      const metadata = await safeSharp(part).metadata();
      composites.push({
        input: part,
        left: Math.floor((maxWidth - (metadata.width ?? 0)) / 2),
        top: combinedHeight,
      });
      combinedHeight += metadata.height ?? 0;
    }
    const overlay = await safeSharp({
      create: {
        width: maxWidth,
        height: combinedHeight,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite(composites)
      .png()
      .toBuffer();
    const { data, info } = await safeSharp(overlay)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    for (let offset = 3; offset < data.length; offset += 4)
      data[offset] = Math.round((data[offset] ?? 0) * layer.opacity);
    return safeSharp(data, {
      raw: { width: info.width, height: info.height, channels: 4 },
    })
      .png()
      .toBuffer();
  }
}
