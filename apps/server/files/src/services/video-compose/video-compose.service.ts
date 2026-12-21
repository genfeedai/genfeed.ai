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
import { UploadService } from '@files/services/upload/upload.service';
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

export type VideoComposeResponse = {
  duration: number;
  publicUrl: string;
  s3Key: string;
  success: true;
};

type ComposeSource = { extension: '.mp4' | '.png'; url: string };

const video = (url: string): ComposeSource => ({ extension: '.mp4', url });
const image = (url: string): ComposeSource => ({ extension: '.png', url });

/**
 * Stacks two videos into one frame, sets a text label on one video, or paints
 * product label artwork over the marker on a product in one video.
 */
@Injectable()
export class VideoComposeService {
  constructor(
    @Inject(FFmpegService) private readonly ffmpegService: FFmpegService,
    private readonly logger: LoggerService,
    @Inject(UploadService) private readonly uploadService: UploadService,
    @Inject(LabelLockService)
    private readonly labelLockService: LabelLockService,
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

  private async run(
    kind: 'label-composite' | 'split-screen' | 'text-overlay',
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
