import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { S3Service } from '@files/services/s3/s3.service';
import type {
  VideoTileRequest,
  VideoTileResult,
} from '@files/services/video-tile/video-tile.interfaces';
import type { StorageProvider } from '@genfeedai/storage';
import { assertStoredObjectKey } from '@libs/security/stored-object-key';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';
import {
  Inject,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';

/** Only a tile copy may be written: never an original or a full public copy. */
const TILE_KEY_PATTERN = /^public\/media\/[\w-]+\/public-tile\/[\w-]+\.mp4$/;
/** The short side. At 480 the small print inside a clip is soft on a sharp screen. */
const TILE_SHORT_SIDE = 720;
const MAX_SOURCE_BYTES = 512 * 1024 * 1024;
const MAX_DURATION_SECONDS = 180;
const DOWNLOAD_LINK_SECONDS = 300;

/**
 * Makes the small copy of a public video that a tile on a creator's page plays.
 * One encoder thread, so a customer's own render keeps the rest of the machine.
 */
@Injectable()
export class VideoTileService {
  constructor(
    @Inject('STORAGE_PROVIDER') private readonly storage: StorageProvider,
    private readonly ffmpeg: FFmpegService,
    private readonly s3: S3Service,
  ) {}

  async render({
    destinationKey,
    sourceKey,
  }: VideoTileRequest): Promise<VideoTileResult> {
    assertStoredObjectKey(sourceKey, createBadRequest);
    if (!TILE_KEY_PATTERN.test(destinationKey ?? '')) {
      throw createBadRequest('destinationKey is not a tile copy');
    }
    await mkdir(FILES_TMP_ROOT, { recursive: true });
    const directory = await mkdtemp(path.join(FILES_TMP_ROOT, 'video-tile-'));
    try {
      const input = path.join(directory, 'input.mp4');
      const output = path.join(directory, 'output.mp4');
      await this.s3.downloadFromUrl(
        await this.s3.getPresignedDownloadUrlForStoredKey(
          sourceKey,
          DOWNLOAD_LINK_SECONDS,
        ),
        input,
        MAX_SOURCE_BYTES,
      );
      const { format } = await this.ffmpeg.getVideoMetadata(input);
      if (Number(format?.duration ?? 0) > MAX_DURATION_SECONDS) {
        throw createBadRequest('Video is too long for a tile copy');
      }
      await this.encode(input, output);
      const { size } = await stat(output);
      const storageKey = await this.storage.uploadFromFile(
        destinationKey,
        output,
        FILES_TMP_ROOT,
        'video/mp4',
      );
      return { size, storageKey };
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }

  private async encode(input: string, output: string): Promise<void> {
    const side = TILE_SHORT_SIDE;
    const { code } = await this.ffmpeg.executeFFmpegCapture([
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      '-threads',
      '1',
      '-i',
      input,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-filter_threads',
      '1',
      '-vf',
      `scale='if(gt(iw,ih),-2,trunc(min(${side},iw)/2)*2)':'if(gt(iw,ih),trunc(min(${side},ih)/2)*2,-2)'`,
      '-c:v',
      'libx264',
      '-threads',
      '1',
      '-preset',
      'veryfast',
      '-crf',
      '28',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-movflags',
      '+faststart',
      '-map_metadata',
      '-1',
      '-y',
      output,
    ]);
    if (code !== 0) {
      throw new InternalServerErrorException('Tile copy could not be encoded');
    }
  }
}
