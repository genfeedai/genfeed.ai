import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { ConfigService } from '@files/config/config.service';
import { downloadPublicMedia } from '@files/services/audio-overlay/media-download';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import {
  LABEL_LOCK_SHAPES,
  LabelLockService,
  type LabelLockShape,
} from '@files/services/label-lock/label-lock.service';
import { OrbitBlockoutService } from '@files/services/orbit-blockout/orbit-blockout.service';
import { UploadService } from '@files/services/upload/upload.service';
import {
  ORBIT_BLOCKOUT_MAX_CHARACTERS,
  ORBIT_BLOCKOUT_MOVES,
  ORBIT_BLOCKOUT_SECONDS,
  type OrbitBlockoutMove,
} from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';

const VIDEO_DOWNLOAD_LIMIT_BYTES = 500 * 1024 * 1024;
const MAX_LABEL_CHARS = 80;
const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 400;
/** Reference-video models refuse a guide clip smaller than this on a side. */
const MIN_BLOCKOUT_SIDE = 480;
const MAX_BLOCKOUT_SIDE = 1920;
const COLOR_PATTERN = /^(#[0-9a-fA-F]{6}|[a-z]{3,20})$/;

export type SplitScreenRequest = {
  audioFrom?: 'first' | 'none' | 'second';
  height?: number;
  layout?: 'horizontal' | 'vertical';
  outputKey?: string;
  urls: string[];
  width?: number;
};

export type TextOverlayRequest = {
  fontColor?: string;
  fontSize?: number;
  outputKey?: string;
  position?: 'bottom' | 'center' | 'top';
  text: string;
  videoUrl: string;
};

export type LabelCompositeRequest = {
  labelUrl: string;
  markerUrl: string;
  outputKey?: string;
  shape: LabelLockShape;
  videoUrl: string;
};

export type OrbitBlockoutRequest = {
  characters: number;
  durationSeconds: number;
  height: number;
  move: OrbitBlockoutMove;
  outputKey?: string;
  width: number;
};

export type TrimVideoRequest = {
  endTime?: number;
  outputKey?: string;
  startTime: number;
  videoUrl: string;
};

export type VideoComposeResponse = {
  duration: number;
  publicUrl: string;
  s3Key: string;
  success: true;
};

type ComposeSource = { extension: '.mp4' | '.png'; url: string };

const video = (url: string): ComposeSource => ({ extension: '.mp4', url });
const image = (url: string): ComposeSource => ({ extension: '.png', url });

const isWholeNumberIn = (value: unknown, min: number, max: number): boolean =>
  Number.isInteger(value) &&
  (value as number) >= min &&
  (value as number) <= max;

/**
 * Stacks two videos into one frame, cuts one video to a time range, sets a text label on one video, paints
 * product label artwork over the marker on a product in one video, or draws a
 * blockout of characters with the camera travelling around them.
 */
@Injectable()
export class VideoComposeService {
  constructor(
    @Inject(FFmpegService) private readonly ffmpegService: FFmpegService,
    private readonly logger: LoggerService,
    @Inject(UploadService) private readonly uploadService: UploadService,
    @Inject(LabelLockService)
    private readonly labelLockService: LabelLockService,
    @Inject(OrbitBlockoutService)
    private readonly orbitBlockoutService: OrbitBlockoutService,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  async splitScreen(body: SplitScreenRequest): Promise<VideoComposeResponse> {
    if (!Array.isArray(body.urls) || body.urls.length !== 2) {
      throw new HttpException(
        'Split screen needs exactly two video urls',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (body.layout && !['horizontal', 'vertical'].includes(body.layout)) {
      throw new HttpException('Invalid layout', HttpStatus.BAD_REQUEST);
    }
    if (
      body.audioFrom &&
      !['first', 'none', 'second'].includes(body.audioFrom)
    ) {
      throw new HttpException('Invalid audioFrom', HttpStatus.BAD_REQUEST);
    }
    return this.run(
      'split-screen',
      body.urls.map(video),
      body.outputKey,
      (inputs, output) =>
        this.ffmpegService.stackVideos(
          inputs[0] as string,
          inputs[1] as string,
          output,
          {
            audioFrom: body.audioFrom,
            height: body.height,
            layout: body.layout,
            width: body.width,
          },
        ),
    );
  }

  async textOverlay(body: TextOverlayRequest): Promise<VideoComposeResponse> {
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!body.videoUrl || !text) {
      throw new HttpException(
        'videoUrl and text are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (body.position && !['bottom', 'center', 'top'].includes(body.position)) {
      throw new HttpException('Invalid position', HttpStatus.BAD_REQUEST);
    }
    if (body.fontColor && !COLOR_PATTERN.test(body.fontColor)) {
      throw new HttpException('Invalid fontColor', HttpStatus.BAD_REQUEST);
    }
    if (
      body.fontSize !== undefined &&
      !(
        Number.isInteger(body.fontSize) &&
        body.fontSize >= MIN_FONT_SIZE &&
        body.fontSize <= MAX_FONT_SIZE
      )
    ) {
      throw new HttpException('Invalid fontSize', HttpStatus.BAD_REQUEST);
    }
    return this.run(
      'text-overlay',
      [video(body.videoUrl)],
      body.outputKey,
      (inputs, output) =>
        this.ffmpegService.addTextOverlay(
          inputs[0] as string,
          output,
          text.slice(0, MAX_LABEL_CHARS),
          {
            fontColor: body.fontColor,
            fontSize: body.fontSize,
            position: body.position,
          },
        ),
    );
  }

  async trimVideo(body: TrimVideoRequest): Promise<VideoComposeResponse> {
    const { endTime, startTime, videoUrl } = body;
    if (
      !videoUrl ||
      !Number.isFinite(startTime) ||
      startTime < 0 ||
      (endTime !== undefined &&
        !(Number.isFinite(endTime) && endTime > startTime))
    ) {
      throw new HttpException(
        'A trim needs a videoUrl, a startTime of 0 or more and an endTime after it',
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.run(
      'trim',
      [video(videoUrl)],
      body.outputKey,
      async ([input], output) => {
        const length = Number(
          (await this.ffmpegService.probe(input as string)).format.duration,
        );
        const end = Math.min(endTime ?? length, length);
        if (!(end > startTime)) {
          throw new HttpException(
            `The video is ${length} seconds long, so nothing is left after ${startTime} seconds`,
            HttpStatus.BAD_REQUEST,
          );
        }
        await this.ffmpegService.trimVideoToDuration(
          input as string,
          output,
          end - startTime,
          startTime,
        );
      },
    );
  }

  async labelComposite(
    body: LabelCompositeRequest,
  ): Promise<VideoComposeResponse> {
    if (!body.videoUrl || !body.labelUrl || !body.markerUrl) {
      throw new HttpException(
        'videoUrl, labelUrl and markerUrl are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const shape = LABEL_LOCK_SHAPES.find((option) => option === body.shape);
    if (!shape) {
      throw new HttpException(
        'Invalid shape: use can or box',
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.run(
      'label-composite',
      [video(body.videoUrl), image(body.labelUrl), image(body.markerUrl)],
      body.outputKey,
      ([videoPath, labelPath, markerPath], outputPath) =>
        this.labelLockService.composite({
          labelPath: labelPath as string,
          markerPath: markerPath as string,
          outputPath,
          shape,
          videoPath: videoPath as string,
        }),
    );
  }

  async orbitBlockout(
    body: OrbitBlockoutRequest,
  ): Promise<VideoComposeResponse> {
    const { characters, durationSeconds, height, width } = body;
    const move = ORBIT_BLOCKOUT_MOVES.find((option) => option === body.move);
    const { max, min } = ORBIT_BLOCKOUT_SECONDS;
    if (
      !move ||
      !isWholeNumberIn(characters, 1, ORBIT_BLOCKOUT_MAX_CHARACTERS) ||
      !isWholeNumberIn(durationSeconds, min, max) ||
      ![width, height].every(
        (side) =>
          isWholeNumberIn(side, MIN_BLOCKOUT_SIDE, MAX_BLOCKOUT_SIDE) &&
          side % 2 === 0,
      )
    ) {
      throw new HttpException(
        `A blockout needs 1 to ${ORBIT_BLOCKOUT_MAX_CHARACTERS} characters, ${min} to ${max} seconds, a move (${ORBIT_BLOCKOUT_MOVES.join(', ')}) and even sides of ${MIN_BLOCKOUT_SIDE} to ${MAX_BLOCKOUT_SIDE} pixels`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.run('orbit-blockout', [], body.outputKey, (_inputs, output) =>
      this.orbitBlockoutService.render(
        { characters, durationSeconds, height, move, width },
        output,
      ),
    );
  }

  private async run(
    kind:
      | 'label-composite'
      | 'orbit-blockout'
      | 'split-screen'
      | 'text-overlay'
      | 'trim',
    sources: readonly ComposeSource[],
    outputKey: string | undefined,
    render: (inputs: string[], output: string) => Promise<void>,
  ): Promise<VideoComposeResponse> {
    const tmpDir = this.ffmpegService.getTempPath(kind);
    const stamp = `${Date.now()}_${Math.random().toString(36).substring(7)}`;
    const inputs = sources.map((source, index) =>
      path.resolve(tmpDir, `input${index}_${stamp}${source.extension}`),
    );
    const output = path.resolve(tmpDir, `output_${stamp}.mp4`);
    try {
      for (const [index, source] of sources.entries()) {
        fs.writeFileSync(
          inputs[index] as string,
          await downloadPublicMedia(
            source.url,
            VIDEO_DOWNLOAD_LIMIT_BYTES,
            this.configService,
          ),
        );
      }
      await render(inputs, output);
      const finalKey = this.configService?.isAuthorizedMediaDeliveryEnabled
        ? `${kind}/${randomUUID()}.mp4`
        : outputKey || `${kind}/${stamp}.mp4`;
      const upload = await this.uploadService.uploadToS3(finalKey, 'videos', {
        path: output,
        type: 'file',
      });
      if (this.configService?.isAuthorizedMediaDeliveryEnabled && !upload.s3Key)
        throw new Error(`The ${kind} upload returned no stored key`);
      return {
        duration: Number(
          (await this.ffmpegService.probe(output)).format.duration,
        ),
        publicUrl: upload.publicUrl,
        s3Key: upload.s3Key || `ingredients/videos/${finalKey}`,
        success: true,
      };
    } catch (error: unknown) {
      this.logger.error(`Failed to process ${kind}:`, error);
      if (error instanceof HttpException) throw error;
      throw new HttpException(
        (error as { message?: string } | null)?.message ||
          `Failed to process ${kind}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    } finally {
      for (const file of [...inputs, output]) {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      }
    }
  }
}
