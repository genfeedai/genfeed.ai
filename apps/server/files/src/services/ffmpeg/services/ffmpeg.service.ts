import type { LoudnormTargetOptions } from '@files/services/ffmpeg/helpers/loudnorm.helper';
import type { RepostVariantOptions } from '@files/services/ffmpeg/helpers/repost-variant-args.helper';
import { FFmpegCoreService } from '@files/services/ffmpeg/services/ffmpeg-core.service';
import { FFmpegEffectsService } from '@files/services/ffmpeg/services/ffmpeg-effects.service';
import { FFmpegMergeService } from '@files/services/ffmpeg/services/ffmpeg-merge.service';
import { FFmpegTransformService } from '@files/services/ffmpeg/services/ffmpeg-transform.service';
import {
  FFmpegProgress,
  FFprobeData,
} from '@files/shared/interfaces/ffmpeg.interfaces';
import { VideoEaseCurve } from '@genfeedai/contracts';
import type { IChannelVideoTarget } from '@genfeedai/contracts/interfaces';
import { Injectable } from '@nestjs/common';

const END_FRAME_COMPARE_SIZE = 128;
/** A video cropped or padded further than this shows other framing than its clip. */
const SHOT_SHAPE_TOLERANCE = 0.05;
const SSIM_ALL_PATTERN = /All:([0-9.]+)/;

/**
 * FFmpegService - Facade for all FFmpeg operations.
 *
 * Delegates to specialized services:
 * - FFmpegCoreService: Binary execution, probing, temp files
 * - FFmpegTransformService: Resize, scale, trim, compress, convert
 * - FFmpegMergeService: Concatenation, merging, transitions
 * - FFmpegEffectsService: Ken Burns, split screens, overlays
 */
@Injectable()
export class FFmpegService {
  constructor(
    private readonly core: FFmpegCoreService,
    private readonly transform: FFmpegTransformService,
    private readonly merge: FFmpegMergeService,
    private readonly effects: FFmpegEffectsService,
  ) {}

  async probe(inputPath: string): Promise<FFprobeData> {
    return this.core.probe(inputPath);
  }

  async hasAudioStream(inputPath: string): Promise<boolean> {
    return this.core.hasAudioStream(inputPath);
  }

  async measureAudioSeconds(
    inputPath: string,
    limitSeconds: number,
  ): Promise<number> {
    return this.core.measureAudioSeconds(inputPath, limitSeconds);
  }

  async getVideoMetadata(videoPath: string): Promise<FFprobeData> {
    return this.core.getVideoMetadata(videoPath);
  }

  getTempPath(type: string, ingredientId?: string): string {
    return this.core.getTempPath(type, ingredientId);
  }

  async removeTempDir(type: string, ingredientId: string): Promise<void> {
    return this.core.removeTempDir(type, ingredientId);
  }

  async cleanupTempFiles(...filePaths: string[]): Promise<void> {
    return this.core.cleanupTempFiles(...filePaths);
  }

  async executeFFmpegCapture(
    args: string[],
  ): Promise<{ stdout: string; stderr: string; code: number | null }> {
    return this.core.executeFFmpegCapture(args);
  }

  async inspectVideoQa(
    inputPath: string,
    options: {
      blackDurationSeconds: number;
      freezeDurationSeconds: number;
      contactSheetPath?: string;
      /** The requested last frame: its similarity to the clip's last frame is measured. */
      endFramePath?: string;
      /** Adds cropdetect to the detect pass so bars and gutters show in the log. */
      isBorderCheckEnabled?: boolean;
      /** One still picture: logs its brightness and colour range instead of moments in time. */
      isStill?: boolean;
    },
  ): Promise<{
    probeJson: string;
    detectLog: string;
    loudnessLog: string | null;
    decodeOk: boolean;
    endFrameSsim: number | null;
  }> {
    let probeJson = '{}';
    let decodeOk = false;
    let isAudioOnly = false;

    try {
      const probeData = await this.core.probe(inputPath);
      probeJson = JSON.stringify(probeData);
      isAudioOnly =
        probeData.streams.length > 0 &&
        probeData.streams.every((stream) => stream.codec_type === 'audio');
      decodeOk = true;
    } catch {
      decodeOk = false;
    }

    const decodeCheck = await this.core.executeFFmpegCapture([
      '-v',
      'error',
      '-i',
      inputPath,
      '-f',
      'null',
      '-',
    ]);
    if (decodeCheck.code !== 0 || decodeCheck.stderr.trim().length > 0) {
      decodeOk = false;
    }

    const detectFilter = options.isStill
      ? 'signalstats,metadata=mode=print'
      : `blackdetect=d=${options.blackDurationSeconds}:pix_th=0.10,freezedetect=n=0.003:d=${options.freezeDurationSeconds}${options.isBorderCheckEnabled ? ',cropdetect=limit=24:round=2:reset=0' : ''},select='gt(scene,0.3)',showinfo`;
    const detect = isAudioOnly
      ? null
      : await this.core.executeFFmpegCapture([
          '-hide_banner',
          '-i',
          inputPath,
          '-vf',
          detectFilter,
          '-an',
          '-f',
          'null',
          '-',
        ]);

    if (decodeOk && detect && detect.code !== 0)
      throw new Error('Video signal analysis unavailable');

    let loudnessLog: string | null = null;
    const hasAudio = await this.core.hasAudioStream(inputPath);
    if (hasAudio) {
      const loudness = await this.core.executeFFmpegCapture([
        '-hide_banner',
        '-i',
        inputPath,
        '-af',
        'ebur128=peak=true,silencedetect=noise=-45dB:d=0.1',
        '-f',
        'null',
        '-',
      ]);
      if (loudness.code !== 0)
        throw new Error('Audio signal analysis unavailable');
      loudnessLog = loudness.stderr;
    }

    if (options.contactSheetPath) {
      try {
        await this.core.executeFFmpeg([
          '-y',
          '-i',
          inputPath,
          '-vf',
          'fps=1,scale=320:-2,tile=4x4',
          '-frames:v',
          '1',
          options.contactSheetPath,
        ]);
      } catch {
        // Optional review artifact; QA report still stands without it.
      }
    }

    const endFrameSsim =
      options.endFramePath && decodeOk
        ? await this.measureEndFrameSimilarity(inputPath, options.endFramePath)
        : null;

    return {
      decodeOk,
      detectLog: detect?.stderr ?? '',
      endFrameSsim,
      loudnessLog,
      probeJson,
    };
  }

  /**
   * SSIM of the clip's last frames against a requested end frame, both
   * scaled to a small grey square so framing and layout count and noise
   * does not. 1 is identical; an unrelated image scores well under 0.3.
   */
  private async measureEndFrameSimilarity(
    inputPath: string,
    endFramePath: string,
  ): Promise<number | null> {
    return this.measureSimilarity(
      ['-sseof', '-0.1', '-i', inputPath],
      ['-i', endFramePath],
    );
  }

  /**
   * Looks for each planned shot where it should be in the joined video: the
   * middle frame of every clip against the frame at that moment. A moment past
   * the end scores 0. A shot is null when it cannot be compared, for example
   * because the video was cropped to another shape.
   */
  async compareShots(
    videoPath: string,
    clipPaths: readonly string[],
    transitionSeconds: number,
  ): Promise<{ hasSourceSound: boolean; similarities: Array<number | null> }> {
    const video = await this.readShape(videoPath);
    const similarities: Array<number | null> = [];
    let hasSourceSound = false;
    let start = 0;
    for (const clipPath of clipPaths) {
      const clip = await this.readShape(clipPath);
      hasSourceSound ||= clip.hasSound;
      const middle = clip.duration / 2;
      const isComparable =
        Math.abs(clip.ratio / video.ratio - 1) <= SHOT_SHAPE_TOLERANCE;
      if (start + middle >= video.duration) similarities.push(0);
      else if (!isComparable) similarities.push(null);
      else
        similarities.push(
          await this.measureSimilarity(
            ['-ss', String(start + middle), '-i', videoPath],
            ['-ss', String(middle), '-i', clipPath],
            ['-frames:v', '1'],
          ),
        );
      start += clip.duration - transitionSeconds;
    }
    return { hasSourceSound, similarities };
  }

  private async readShape(
    filePath: string,
  ): Promise<{ duration: number; hasSound: boolean; ratio: number }> {
    const { format, streams } = await this.core.probe(filePath);
    const picture = streams.find((stream) => stream.codec_type === 'video');
    const duration = Number(format?.duration);
    const ratio = Number(picture?.width) / Number(picture?.height);
    if (!(duration > 0) || !(ratio > 0))
      throw new Error('A shot could not be measured');
    return {
      duration,
      hasSound: streams.some((stream) => stream.codec_type === 'audio'),
      ratio,
    };
  }

  private async measureSimilarity(
    main: readonly string[],
    reference: readonly string[],
    output: readonly string[] = [],
  ): Promise<number | null> {
    const result = await this.core.executeFFmpegCapture([
      '-hide_banner',
      ...main,
      ...reference,
      '-filter_complex',
      `[0:v]scale=${END_FRAME_COMPARE_SIZE}:${END_FRAME_COMPARE_SIZE},format=gray[main];[1:v]scale=${END_FRAME_COMPARE_SIZE}:${END_FRAME_COMPARE_SIZE},format=gray[ref];[main][ref]ssim`,
      ...output,
      '-an',
      '-f',
      'null',
      '-',
    ]);
    const match = SSIM_ALL_PATTERN.exec(result.stderr);
    const value = match ? Number(match[1]) : Number.NaN;
    return Number.isFinite(value) ? value : null;
  }

  // ============================================================
  // Transform Operations (delegated to FFmpegTransformService)
  // ============================================================

  async resizeVideo(
    inputPath: string,
    outputPath: string,
    width: number,
    height: number,
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.transform.resizeVideo(
      inputPath,
      outputPath,
      width,
      height,
      onProgress,
    );
  }

  async scaleVideo(
    inputPath: string,
    outputPath: string,
    dimensions: { width: number; height: number },
    options?: {
      videoCodec?: string;
      preset?: string;
      crf?: string;
      pixelFormat?: string;
    },
  ): Promise<void> {
    return this.transform.scaleVideo(
      inputPath,
      outputPath,
      dimensions,
      options,
    );
  }

  async trimVideoToDuration(
    inputPath: string,
    outputPath: string,
    duration: number,
    startTime?: number,
  ): Promise<void> {
    return this.transform.trimVideoToDuration(
      inputPath,
      outputPath,
      duration,
      startTime,
    );
  }

  async trimVideo(
    inputPath: string,
    outputPath: string,
    startTime: number,
    duration: number,
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.transform.trimVideo(
      inputPath,
      outputPath,
      startTime,
      duration,
      onProgress,
    );
  }

  async compressVideo(
    inputPath: string,
    outputPath: string,
    options?: {
      crf?: number;
      preset?: string;
      videoBitrate?: string;
      audioBitrate?: string;
    },
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<string> {
    return this.transform.compressVideo(
      inputPath,
      outputPath,
      options,
      onProgress,
    );
  }

  async convertForChannel(
    inputPath: string,
    outputPath: string,
    target: IChannelVideoTarget,
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<string> {
    return this.transform.convertForChannel(
      inputPath,
      outputPath,
      target,
      onProgress,
    );
  }

  async convertToPortrait(
    inputPath: string,
    outputPath: string,
    dimensions?: { width: number; height: number },
    onProgress?: (progress: FFmpegProgress) => void,
    framingMode?: 'center-crop' | 'contain-blur',
  ): Promise<void> {
    return this.transform.convertToPortrait(
      inputPath,
      outputPath,
      dimensions,
      onProgress,
      framingMode,
    );
  }

  async reverseVideo(
    inputPath: string,
    outputPath: string,
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.transform.reverseVideo(inputPath, outputPath, onProgress);
  }

  async mirrorVideo(
    inputPath: string,
    outputPath: string,
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.transform.mirrorVideo(inputPath, outputPath, onProgress);
  }

  async repostVariantVideo(
    inputPath: string,
    outputPath: string,
    options: RepostVariantOptions,
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.transform.repostVariantVideo(
      inputPath,
      outputPath,
      options,
      onProgress,
    );
  }

  async applyPortraitBlur(
    inputPath: string,
    outputPath: string,
    blurAmount?: number,
  ): Promise<void> {
    return this.transform.applyPortraitBlur(inputPath, outputPath, blurAmount);
  }

  async createPortraitWithBlur(
    inputPath: string,
    outputPath: string,
    dimensions: { width: number; height: number },
  ): Promise<void> {
    return this.transform.createPortraitWithBlur(
      inputPath,
      outputPath,
      dimensions,
    );
  }

  async convertVideoToAudio(
    inputPath: string,
    outputPath: string,
    options?: {
      audioCodec?: string;
      audioBitrate?: string;
      format?: string;
    },
  ): Promise<void> {
    return this.transform.convertVideoToAudio(inputPath, outputPath, options);
  }

  async extractFrame(
    inputPath: string,
    outputPath: string,
    timeInSeconds: number,
  ): Promise<string> {
    return this.transform.extractFrame(inputPath, outputPath, timeInSeconds);
  }

  async convertToGif(
    inputPath: string,
    outputPath: string,
    options?: { width?: number; fps?: number },
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.transform.convertToGif(
      inputPath,
      outputPath,
      options,
      onProgress,
    );
  }

  async videoToGif(
    inputPath: string,
    outputPath: string,
    options?: {
      width?: number;
      fps?: number;
      startTime?: string;
      duration?: string;
    },
  ): Promise<void> {
    return this.transform.videoToGif(inputPath, outputPath, options);
  }

  // ============================================================
  // Merge Operations (delegated to FFmpegMergeService)
  // ============================================================

  async concatenateVideos(
    inputPaths: string[],
    outputPath: string,
    options?: {
      videoCodec?: string;
      audioCodec?: string;
      includeAudio?: boolean;
    },
  ): Promise<void> {
    return this.merge.concatenateVideos(inputPaths, outputPath, options);
  }

  async mergeNormalizedVideos(
    inputPaths: string[],
    outputPath: string,
    width: number,
    height: number,
  ): Promise<void> {
    return this.merge.mergeNormalizedVideos(
      inputPaths,
      outputPath,
      width,
      height,
    );
  }

  async mergeVideos(
    videoPaths: string[],
    outputPath: string,
    options?: { muteVideoAudio?: boolean; easeToHold?: boolean },
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.merge.mergeVideos(videoPaths, outputPath, options, onProgress);
  }

  async appendEndCard(
    videoPath: string,
    cardImagePath: string,
    outputPath: string,
    options: { durationSeconds: number },
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.merge.appendEndCard(
      videoPath,
      cardImagePath,
      outputPath,
      options,
      onProgress,
    );
  }

  async mergeVideosWithTransitions(
    videoPaths: string[],
    outputPath: string,
    options?: {
      muteVideoAudio?: boolean;
      transition?: string;
      transitionDuration?: number;
    },
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.merge.mergeVideosWithTransitions(
      videoPaths,
      outputPath,
      options,
      onProgress,
    );
  }

  async mergeVideosWithMusic(
    videoPaths: string[],
    outputPath: string,
    options?: {
      musicPath?: string;
      musicVolume?: number;
      muteVideoAudio?: boolean;
      videoCodec?: string;
      audioCodec?: string;
      preset?: string;
      crf?: string;
    },
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.merge.mergeVideosWithMusic(
      videoPaths,
      outputPath,
      options,
      onProgress,
    );
  }

  // ============================================================
  // Effects Operations (delegated to FFmpegEffectsService)
  // ============================================================

  async imageToVideoWithKenBurns(
    inputPath: string,
    outputPath: string,
    options?: {
      duration?: number;
      fps?: number;
      width?: number;
      height?: number;
      zoom?: number;
    },
  ): Promise<void> {
    return this.effects.imageToVideoWithKenBurns(
      inputPath,
      outputPath,
      options,
    );
  }

  async generateKenBurnsSlide(
    inputPath: string,
    outputPath: string,
    options: {
      duration: number;
      zoomDirection: string;
      fps?: number;
      zoomFactor?: string;
      dimensions: { width: number; height: number };
    },
  ): Promise<void> {
    return this.effects.generateKenBurnsSlide(inputPath, outputPath, options);
  }

  async createKenBurnsVideoWithTransitions(
    slidePaths: string[],
    outputPath: string,
    options: {
      slideTexts: Array<{ duration: number }>;
      transitionDuration: number;
      fps: number;
      dimensions: { width: number; height: number };
      totalDuration: number;
      zoomEaseCurve?: VideoEaseCurve;
      zoomConfigs?: Array<{
        startZoom?: number;
        endZoom?: number;
        startX?: number;
        startY?: number;
        endX?: number;
        endY?: number;
      }>;
    },
  ): Promise<void> {
    return this.effects.createKenBurnsVideoWithTransitions(
      slidePaths,
      outputPath,
      options,
    );
  }

  async createSplitScreen(
    leftInputPath: string,
    rightInputPath: string,
    outputPath: string,
    options?: {
      width?: number;
      height?: number;
      audioFrom?: 'left' | 'right' | 'mix';
    },
  ): Promise<void> {
    return this.effects.createSplitScreen(
      leftInputPath,
      rightInputPath,
      outputPath,
      options,
    );
  }

  /** Encodes numbered still frames as a silent H.264 video. */
  async encodeFrames(
    framePattern: string,
    fps: number,
    outputPath: string,
  ): Promise<void> {
    return this.core.executeFFmpeg([
      '-y',
      '-framerate',
      String(fps),
      '-i',
      framePattern,
      '-c:v',
      'libx264',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      outputPath,
    ]);
  }

  async stackVideos(
    firstInputPath: string,
    secondInputPath: string,
    outputPath: string,
    options?: {
      layout?: 'horizontal' | 'vertical';
      width?: number;
      height?: number;
      audioFrom?: 'first' | 'none' | 'second';
    },
  ): Promise<void> {
    return this.effects.stackVideos(
      firstInputPath,
      secondInputPath,
      outputPath,
      options,
    );
  }

  async createVerticalSplitScreen(
    topInputPath: string,
    bottomInputPath: string,
    outputPath: string,
    dimensions: { width: number; height: number },
  ): Promise<void> {
    return this.effects.createVerticalSplitScreen(
      topInputPath,
      bottomInputPath,
      outputPath,
      dimensions,
    );
  }

  async addTextOverlay(
    inputPath: string,
    outputPath: string,
    text: string,
    options?: {
      fontFile?: string;
      fontSize?: number;
      fontColor?: string;
      position?: string;
    },
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.effects.addTextOverlay(
      inputPath,
      outputPath,
      text,
      options,
      onProgress,
    );
  }

  async applyColorLut(
    inputPath: string,
    lutPath: string,
    outputPath: string,
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.effects.applyColorLut(
      inputPath,
      lutPath,
      outputPath,
      onProgress,
    );
  }

  async addCaptions(
    inputPath: string,
    outputPath: string,
    captionsPath: string | undefined,
    onProgress?: (progress: FFmpegProgress) => void,
    options?: { muteVideoAudio?: boolean },
  ): Promise<void> {
    return this.effects.addCaptions(
      inputPath,
      outputPath,
      captionsPath,
      onProgress,
      options,
    );
  }

  async burnCaptions(
    inputPath: string,
    outputPath: string,
    filterScriptPath: string,
    onProgress?: (progress: FFmpegProgress) => void,
    options?: { muteVideoAudio?: boolean },
  ): Promise<void> {
    return this.effects.burnCaptions(
      inputPath,
      outputPath,
      filterScriptPath,
      onProgress,
      options,
    );
  }

  async addAudioAndTextToVideo(
    inputPath: string,
    outputPath: string,
    options?: {
      audioPath?: string;
      filters?: string[];
      videoCodec?: string;
      audioCodec?: string;
      includeAudio?: boolean;
    },
  ): Promise<void> {
    return this.effects.addAudioAndTextToVideo(inputPath, outputPath, options);
  }

  async addComplexAudioMix(
    videoPath: string,
    outputPath: string,
    options: {
      musicPath: string;
      voicePaths: string[];
      slideTexts: Array<{ duration: number }>;
      filters: string[];
      musicVolume?: number;
    },
  ): Promise<void> {
    return this.effects.addComplexAudioMix(videoPath, outputPath, options);
  }

  async overlayAudio(
    videoPath: string,
    audioPath: string,
    outputPath: string,
    options?: {
      mixMode: 'replace' | 'mix' | 'background';
      audioVolume?: number;
      videoVolume?: number;
      fadeIn?: number;
      fadeOut?: number;
    },
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.effects.overlayAudio(
      videoPath,
      audioPath,
      outputPath,
      options,
      onProgress,
    );
  }

  async normalizeAudioLoudness(
    inputPath: string,
    outputPath: string,
    options?: LoudnormTargetOptions,
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    return this.effects.normalizeAudioLoudness(
      inputPath,
      outputPath,
      options,
      onProgress,
    );
  }
}
