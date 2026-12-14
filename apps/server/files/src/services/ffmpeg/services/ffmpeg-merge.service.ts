import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { SecurityUtil } from '@files/helpers/utils/security/security.util';
import { parseFrameRate } from '@files/services/ffmpeg/helpers/frame-rate.helper';
import { buildTransitionFilterGraph } from '@files/services/ffmpeg/helpers/transition-filter-graph.helper';
import { FFmpegCoreService } from '@files/services/ffmpeg/services/ffmpeg-core.service';
import {
  FFmpegProgress,
  FFprobeData,
  FFprobeStream,
  TransitionMergeClip,
} from '@files/shared/interfaces/ffmpeg.interfaces';
import { VideoTransition } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';

/** Width over height of one pixel; 1 when FFprobe reports none (`0:1`). */
function parsePixelAspect(ratio: string | undefined): number {
  const [width, height] = (ratio ?? '').split(':').map(Number);
  return width > 0 && height > 0 ? width / height : 1;
}

/** Rounds down to an even size, which yuv420p encoders require. */
function toEven(size: number): number {
  const whole = Math.floor(size);
  return whole - (whole % 2);
}

/**
 * Video merging and concatenation operations.
 */
@Injectable()
export class FFmpegMergeService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly core: FFmpegCoreService,
    private readonly loggerService: LoggerService,
  ) {}

  async mergeNormalizedVideos(
    inputPaths: string[],
    outputPath: string,
    width: number,
    height: number,
  ): Promise<void> {
    if (
      inputPaths.length < 1 ||
      inputPaths.length > 6 ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 16 ||
      height < 16 ||
      width > 4096 ||
      height > 4096 ||
      width % 2 ||
      height % 2
    )
      throw new Error('Invalid normalized scene composition');
    const paths = await Promise.all(
      inputPaths.map(async (input) => {
        const safe = SecurityUtil.validateFilePath(input);
        SecurityUtil.validateFileExtension(safe);
        await SecurityUtil.validateFileExists(safe);
        await SecurityUtil.validateFileSize(safe);
        const probe = await this.core.probe(safe);
        if (
          !probe.streams.some((stream) => stream.codec_type === 'video') ||
          !probe.streams.some((stream) => stream.codec_type === 'audio')
        )
          throw new Error(
            'Every scene requires generated video and speech audio',
          );
        return safe;
      }),
    );
    const output = SecurityUtil.validateFilePath(outputPath);
    await this.core.ensureOutputDir(output);
    const filters = paths.flatMap((_, index) => [
      `[${index}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS[v${index}]`,
      `[${index}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${index}]`,
    ]);
    filters.push(
      `${paths.map((_, index) => `[v${index}][a${index}]`).join('')}concat=n=${paths.length}:v=1:a=1[v][a]`,
    );
    await this.core.executeFFmpeg([
      '-y',
      ...paths.flatMap((input) => ['-i', input]),
      '-filter_complex',
      filters.join(';'),
      '-map',
      '[v]',
      '-map',
      '[a]',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      output,
    ]);
  }

  /**
   * Concatenate multiple videos
   */
  async concatenateVideos(
    inputPaths: string[],
    outputPath: string,
    options: {
      videoCodec?: string;
      audioCodec?: string;
      includeAudio?: boolean;
    } = {},
  ): Promise<void> {
    const validatedInputPaths = await Promise.all(
      inputPaths.map(async (inputPath) => {
        const validatedPath = SecurityUtil.validateFilePath(inputPath);
        SecurityUtil.validateFileExtension(validatedPath);
        await SecurityUtil.validateFileExists(validatedPath);
        await SecurityUtil.validateFileSize(validatedPath);
        return validatedPath;
      }),
    );

    const validatedOutputPath = SecurityUtil.validateFilePath(outputPath);

    const {
      videoCodec = 'libx264',
      audioCodec = 'aac',
      includeAudio = true,
    } = options;

    const safeVideoCodec = SecurityUtil.validateStringParam(
      videoCodec,
      'videoCodec',
      50,
    );
    const safeAudioCodec = SecurityUtil.validateStringParam(
      audioCodec,
      'audioCodec',
      50,
    );

    await this.core.ensureOutputDir(validatedOutputPath);

    const audioStreams = includeAudio
      ? await Promise.all(
          validatedInputPaths.map((p) => this.core.hasAudioStream(p)),
        )
      : validatedInputPaths.map(() => false);

    const probes = await Promise.all(
      validatedInputPaths.map((p) => this.core.probe(p).catch(() => undefined)),
    );
    const videoDurations = probes.map((probe) => {
      const duration = probe?.format?.duration || probe?.streams[0]?.duration;
      return duration ? parseFloat(duration) : 1;
    });
    const { filters: videoFilters, labels: videoStreamLabels } =
      this.matchConcatInputs(probes);

    const hasAnyAudio = audioStreams.some((has) => has);

    const baseArgs = ['-y'];
    validatedInputPaths.forEach((inputPath) => {
      baseArgs.push('-i', inputPath);
    });

    const args = SecurityUtil.sanitizeCommandArgs(baseArgs);

    let filterComplex = videoFilters.map((filter) => `${filter};`).join('');

    if (hasAnyAudio) {
      const audioStreamLabels: string[] = [];
      let silentAudioFilters = '';

      for (let i = 0; i < validatedInputPaths.length; i++) {
        if (audioStreams[i]) {
          audioStreamLabels.push(`[${i}:a]`);
        } else {
          const duration = videoDurations[i];
          silentAudioFilters += `aevalsrc=0:duration=${duration}:channel_layout=stereo:sample_rate=48000[s${i}];`;
          audioStreamLabels.push(`[s${i}]`);
        }
      }

      filterComplex += silentAudioFilters;

      const videoCount = validatedInputPaths.length;
      const allStreams = [];
      for (let i = 0; i < videoCount; i++) {
        allStreams.push(videoStreamLabels[i]);
        allStreams.push(audioStreamLabels[i]);
      }
      const streamList = allStreams.join('');

      filterComplex += `${streamList}concat=n=${videoCount}:v=1:a=1[outv][outa]`;
    } else {
      filterComplex += `${videoStreamLabels.join('')}concat=n=${validatedInputPaths.length}:v=1:a=0[outv]`;
    }

    args.push(
      '-filter_complex',
      filterComplex,
      '-map',
      '[outv]',
      '-c:v',
      safeVideoCodec,
      '-preset',
      'fast',
    );

    if (hasAnyAudio) {
      args.push('-map', '[outa]', '-c:a', safeAudioCodec);
    }

    args.push('-movflags', '+faststart', validatedOutputPath);

    await this.core.executeFFmpeg(args);
  }

  /**
   * `concat` refuses inputs of different sizes or pixel shapes, and inputs of
   * different frame rates leave it without an output rate: FFmpeg 6 then
   * duplicates frames up to the timebase (1,000,000 fps) and practically never
   * finishes. Mixed inputs are fitted to the first one's displayed size and
   * rate; each is turned into square pixels first, so none changes shape.
   */
  private matchConcatInputs(probes: (FFprobeData | undefined)[]): {
    filters: string[];
    labels: string[];
  } {
    const formats = probes.map((probe) => {
      const video = probe?.streams.find(
        (stream: FFprobeStream) => stream.codec_type === 'video',
      );
      return {
        fps: parseFrameRate(video?.avg_frame_rate),
        height: video?.height,
        sar: parsePixelAspect(video?.sample_aspect_ratio),
        width: video?.width,
      };
    });
    const [first] = formats;
    const isSizeMixed = formats.some(
      ({ height, sar, width }) =>
        height !== first?.height ||
        width !== first?.width ||
        sar !== first?.sar,
    );
    const isRateMixed = formats.some(({ fps }) => fps !== first?.fps);
    if (!first || (!isSizeMixed && !isRateMixed)) {
      return { filters: [], labels: probes.map((_, index) => `[${index}:v]`) };
    }

    // Square pixels first (no change when `sar` is 1); scaling to fit leaves
    // a rounding SAR such as 259:256, which `concat` refuses, so it is reset
    // last.
    const steps = [`fps=${first.fps}`, 'scale=trunc(iw*sar/2)*2:ih'];
    if (isSizeMixed && first.width && first.height) {
      const width = toEven(first.width * first.sar);
      const height = toEven(first.height);
      steps.push(
        `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
      );
    }
    steps.push('setsar=1', 'format=yuv420p');
    return {
      filters: probes.map(
        (_, index) => `[${index}:v]${steps.join(',')}[v${index}]`,
      ),
      labels: probes.map((_, index) => `[v${index}]`),
    };
  }

  private async joinByStreamCopy(
    videoPaths: string[],
    outputPath: string,
    outputArgs: string[],
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    // One list per join: the files worker runs several merges at a time.
    const listFile = path.join(
      this.core.getTempPath('merge'),
      `merge_list_${randomUUID()}.txt`,
    );
    const listContent = videoPaths
      .map((videoPath) => `file '${videoPath.replaceAll("'", "'\\''")}'`)
      .join('\n');

    await fs.writeFile(listFile, listContent);

    try {
      await this.core.executeFFmpeg(
        [
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          listFile,
          '-c',
          'copy',
          ...outputArgs,
          '-y',
          outputPath,
        ],
        onProgress,
      );
    } finally {
      await this.core.cleanupTempFiles(listFile);
    }
  }

  /**
   * Merge multiple videos (simple concat)
   */
  async mergeVideos(
    videoPaths: string[],
    outputPath: string,
    options?: { muteVideoAudio?: boolean; easeToHold?: boolean },
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    if (options?.easeToHold) {
      const { clips, width, height } =
        await this.probeTransitionClips(videoPaths);
      // Stretch the last half-second quadratically, then clone the endpoint
      // for six frames. Re-clock each stream before concatenating silent cuts.
      const filters = clips.map(({ duration }, index) => {
        const start = Math.max(0, duration - 0.5).toFixed(6);
        return `[${index}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,settb=AVTB,setpts='PTS-STARTPTS+pow(max(0,(PTS-STARTPTS)*TB-${start}),2)/TB',fps=30,tpad=stop_mode=clone:stop=6[v${index}]`;
      });
      filters.push(
        clips.map((_, i) => `[v${i}]`).join('') +
          `concat=n=${clips.length}:v=1:a=0[outv]`,
      );
      await this.core.executeFFmpeg(
        [
          '-y',
          ...videoPaths.flatMap((p) => ['-i', p]),
          '-filter_complex',
          filters.join(';'),
          '-map',
          '[outv]',
          '-an',
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-movflags',
          '+faststart',
          outputPath,
        ],
        onProgress,
      );
      return;
    }
    await this.joinByStreamCopy(
      videoPaths,
      outputPath,
      options?.muteVideoAudio ? ['-an'] : [],
      onProgress,
    );
  }

  /**
   * Merge multiple videos with xfade transitions
   */
  async mergeVideosWithTransitions(
    videoPaths: string[],
    outputPath: string,
    options: {
      muteVideoAudio?: boolean;
      transition?: string;
      transitionDuration?: number;
    } = {},
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    const {
      muteVideoAudio = false,
      transition = VideoTransition.DISSOLVE,
      transitionDuration = 0.5,
    } = options;

    if (videoPaths.length < 2 || transition === VideoTransition.NONE) {
      return this.mergeVideos(
        videoPaths,
        outputPath,
        muteVideoAudio ? { muteVideoAudio } : undefined,
        onProgress,
      );
    }

    const { clips, height, width } =
      await this.probeTransitionClips(videoPaths);

    // Muting drops every clip's audio instead of crossfading it.
    const isAudioIncluded = !muteVideoAudio && clips.some((c) => c.hasAudio);
    const graph = buildTransitionFilterGraph({
      clips,
      height,
      isAudioIncluded,
      transition,
      transitionDuration,
      width,
    });

    const args: string[] = ['-y'];
    for (const videoPath of videoPaths) {
      args.push('-i', videoPath);
    }
    args.push(
      '-filter_complex',
      graph.filterComplex,
      '-map',
      graph.videoLabel,
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p',
    );
    if (graph.audioLabel) {
      args.push('-map', graph.audioLabel, '-c:a', 'aac', '-b:a', '192k');
    } else {
      args.push('-an');
    }
    args.push('-movflags', '+faststart', outputPath);

    this.loggerService.debug(
      `Merging ${videoPaths.length} videos with ${transition} transition`,
      {
        durations: clips.map((clip) => clip.duration),
        filterComplex: graph.filterComplex,
        outputDuration: graph.outputDuration,
        service: this.constructorName,
      },
    );

    await this.core.executeFFmpeg(args, onProgress);
  }

  /**
   * Video duration and audio presence of each clip, plus the even-sized
   * output resolution taken from the first clip. A clip that cannot be
   * probed fails the merge instead of being guessed at.
   */
  private async probeTransitionClips(videoPaths: string[]): Promise<{
    clips: TransitionMergeClip[];
    height: number;
    width: number;
  }> {
    const clips: TransitionMergeClip[] = [];
    let width = 0;
    let height = 0;

    for (const [index, videoPath] of videoPaths.entries()) {
      const probeData = await this.core.probe(videoPath);
      const videoStream = probeData.streams.find(
        (stream: FFprobeStream) => stream.codec_type === 'video',
      );
      if (!videoStream) {
        throw new Error(`Transition clip ${index + 1} has no video stream`);
      }

      // The video stream's own length places the transition; the container
      // duration also covers a longer audio track.
      const duration = Number(
        videoStream.duration ?? probeData.format?.duration,
      );
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error(
          `Transition clip ${index + 1} has no positive video duration`,
        );
      }
      clips.push({
        duration,
        hasAudio: probeData.streams.some(
          (stream: FFprobeStream) => stream.codec_type === 'audio',
        ),
      });

      if (index === 0) {
        if (!videoStream.width || !videoStream.height) {
          throw new Error('Transition clip 1 has no video dimensions');
        }
        width = videoStream.width - (videoStream.width % 2);
        height = videoStream.height - (videoStream.height % 2);
      }
    }

    return { clips, height, width };
  }

  /**
   * Close a finished video with a still end card. The card is shown at the
   * video's own size and frame rate, with silence under it when the video
   * has sound, so the join needs no re-timing of the original.
   */
  async appendEndCard(
    videoPath: string,
    cardImagePath: string,
    outputPath: string,
    options: { durationSeconds: number },
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    const { durationSeconds } = options;
    if (
      !Number.isFinite(durationSeconds) ||
      durationSeconds < 1 ||
      durationSeconds > 10
    ) {
      throw new Error('End card duration must be between 1 and 10 seconds');
    }
    const video = SecurityUtil.validateFilePath(videoPath);
    SecurityUtil.validateFileExtension(video);
    await SecurityUtil.validateFileExists(video);
    const card = SecurityUtil.validateFilePath(cardImagePath);
    SecurityUtil.validateFileExtension(card);
    await SecurityUtil.validateFileExists(card);
    const output = SecurityUtil.validateFilePath(outputPath);
    await this.core.ensureOutputDir(output);

    const probe = await this.core.probe(video);
    const videoStream = probe.streams.find(
      (stream: FFprobeStream) => stream.codec_type === 'video',
    );
    if (!videoStream?.width || !videoStream.height) {
      throw new Error('End card needs a video with dimensions');
    }
    const width = videoStream.width - (videoStream.width % 2);
    const height = videoStream.height - (videoStream.height % 2);
    const fps = parseFrameRate(videoStream.avg_frame_rate);
    const hasAudio = probe.streams.some(
      (stream: FFprobeStream) => stream.codec_type === 'audio',
    );

    const duration = durationSeconds.toFixed(3);
    const args = [
      '-y',
      '-i',
      video,
      '-loop',
      '1',
      '-framerate',
      String(fps),
      '-t',
      duration,
      '-i',
      card,
    ];
    const filters = [
      `[0:v]scale=${width}:${height},setsar=1,fps=${fps},format=yuv420p,setpts=PTS-STARTPTS[v0]`,
      `[1:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p,setpts=PTS-STARTPTS[v1]`,
    ];
    if (hasAudio) {
      args.push(
        '-f',
        'lavfi',
        '-t',
        duration,
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=48000',
      );
      filters.push(
        '[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a0]',
        '[2:a]aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a1]',
        '[v0][a0][v1][a1]concat=n=2:v=1:a=1[outv][outa]',
      );
    } else {
      filters.push('[v0][v1]concat=n=2:v=1:a=0[outv]');
    }
    args.push('-filter_complex', filters.join(';'), '-map', '[outv]');
    if (hasAudio) {
      args.push('-map', '[outa]', '-c:a', 'aac', '-b:a', '192k');
    }
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      output,
    );

    this.loggerService.debug(`${this.constructorName} appending end card`, {
      durationSeconds,
      hasAudio,
      height,
      width,
    });
    await this.core.executeFFmpeg(args, onProgress);
  }

  /**
   * Merge multiple video clips with background music
   */
  async mergeVideosWithMusic(
    videoPaths: string[],
    outputPath: string,
    options: {
      musicPath?: string;
      musicVolume?: number;
      muteVideoAudio?: boolean;
      videoCodec?: string;
      audioCodec?: string;
      preset?: string;
      crf?: string;
    } = {},
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    const {
      musicPath,
      musicVolume = 0.05,
      muteVideoAudio = false,
      videoCodec = 'libx264',
      audioCodec = 'aac',
      preset = 'ultrafast',
      crf = '23',
    } = options;

    await this.core.ensureOutputDir(outputPath);

    const args = ['-y'];

    videoPaths.forEach((videoPath) => {
      args.push('-i', videoPath);
    });

    if (musicPath) {
      args.push('-i', musicPath);
    }

    const filterComplex = [];

    if (muteVideoAudio && musicPath) {
      const videoInputs = videoPaths.map((_, i) => `[${i}:v]`).join('');
      filterComplex.push(
        `${videoInputs}concat=n=${videoPaths.length}:v=1:a=0[outv]`,
      );
      filterComplex.push(
        `[${videoPaths.length}:a]volume=${musicVolume}[finala]`,
      );
    } else {
      const videoInputs = videoPaths.map((_, i) => `[${i}:v][${i}:a]`).join('');
      filterComplex.push(
        `${videoInputs}concat=n=${videoPaths.length}:v=1:a=1[outv][outa]`,
      );

      if (musicPath) {
        filterComplex.push(`[${videoPaths.length}:a]volume=${musicVolume}[bg]`);
        filterComplex.push(
          '[outa][bg]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[finala]',
        );
      }
    }

    args.push('-filter_complex', filterComplex.join(';'));
    args.push('-c:v', videoCodec, '-c:a', audioCodec);
    args.push('-preset', preset, '-crf', crf);
    args.push('-movflags', '+faststart', '-pix_fmt', 'yuv420p');
    args.push('-map', '[outv]');

    if (muteVideoAudio && musicPath) {
      args.push('-map', '[finala]');
    } else if (musicPath) {
      args.push('-map', '[finala]');
    } else {
      args.push('-map', '[outa]');
    }

    args.push(outputPath);

    await this.core.executeFFmpeg(args, onProgress);
  }
}
