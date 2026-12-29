import {
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import type { BinaryValidationService } from '@files/services/ffmpeg/config/binary-validation.service';
import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { FFmpegCoreService } from '@files/services/ffmpeg/services/ffmpeg-core.service';
import type { S3Service } from '@files/services/s3/s3.service';
import {
  VideoCompletionPublisherService,
  type VideoCompletionQueueEvent,
} from '@files/services/video-completion/video-completion-publisher.service';
import type { WebSocketService } from '@files/services/websocket/websocket.service';
import type {
  FFmpegProgress,
  FFprobeData,
} from '@files/shared/interfaces/ffmpeg.interfaces';
import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import type { Job, Queue } from 'bullmq';

type OnProgress = (progress: FFmpegProgress) => void;
type Outside = 'delete' | 'download' | 'encode' | 'completion queue' | 'upload';

/** What a browser was told over the websocket. */
interface Notice {
  kind: 'error' | 'progress' | 'success';
  message: unknown;
  path: string;
  room?: string;
  userId?: string;
}

/**
 * Everything outside the files service, kept in memory: storage, the web, the
 * websocket, Redis, the completion queue and the ffmpeg binary. The temp
 * directories are the real ones.
 *
 * A "video" is a line of text. Each encode writes down what it did to its
 * input, so `resize(clip, 1080x1920)` in storage says which steps ran, with
 * which settings and in which order.
 */
export function createMediaWorld() {
  const stored = new Map<string, { body: Buffer; contentType?: string }>();
  const web = new Map<string, string>();
  const fetched: Array<{ maxBytes?: number; url: string }> = [];
  const notices: Notice[] = [];
  const completions: VideoCompletionQueueEvent[] = [];
  const published: Array<{ channel: string; message: unknown }> = [];
  const endCards: Buffer[] = [];
  const errors: string[] = [];
  const failures = new Map<Outside, string>();
  const probes = new Map<
    string,
    { duration?: string; height?: number; width?: number }
  >();
  const directories = new Set<string>();
  const world = {
    /** What ffmpeg reports half way through an encode. */
    progress: { percent: 50 } as FFmpegProgress,
    /** The key storage gives an object, when it is not the requested one. */
    storedAs: undefined as string | undefined,
  };

  const logger = createMockLogger({
    error: (message: string) => {
      errors.push(message);
    },
  });
  const core = new FFmpegCoreService(
    logger,
    {
      getBinaryPaths: () => ({ ffmpegPath: '', ffprobePath: '' }),
    } as unknown as BinaryValidationService,
    asConfigService({ get: () => undefined }),
  );

  const failIfBroken = (part: Outside) => {
    const message = failures.get(part);
    if (message) throw new Error(message);
  };

  const encode = async (
    operation: string,
    inputs: string[],
    output: string,
    details: Array<string | false | undefined>,
    onProgress?: OnProgress,
  ): Promise<void> => {
    onProgress?.(world.progress);
    const sources = inputs.map((input) => readFileSync(input, 'utf8'));
    // ffmpeg leaves a partial file behind when it dies.
    writeFileSync(output, 'partial');
    failIfBroken('encode');
    writeFileSync(
      output,
      `${operation}(${[sources.join(' + '), ...details.filter(Boolean)].join(', ')})`,
    );
  };
  const settings = (options: object = {}) =>
    Object.entries(options)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => `${name}=${value}`);

  const probe = async (file: string): Promise<FFprobeData> => {
    const body = readFileSync(file, 'utf8');
    const known = probes.get(body) ?? { duration: '6' };
    return {
      format: {
        bit_rate: '1000',
        // An unreadable length is missing from the real output too.
        duration: known.duration as string,
        filename: file,
        size: String(statSync(file).size),
      },
      streams: [
        {
          codec_long_name: 'H.264',
          codec_name: 'h264',
          codec_type: 'video',
          height: known.height ?? 64,
          index: 0,
          width: known.width ?? 64,
        },
      ],
    };
  };

  const ffmpeg = {
    addCaptions: (input, output, captions, onProgress, options) =>
      encode(
        'captions',
        [input],
        output,
        [
          captions && `srt=${JSON.stringify(readFileSync(captions, 'utf8'))}`,
          options?.muteVideoAudio && 'muted',
        ],
        onProgress,
      ),
    addTextOverlay: (input, output, text, options, onProgress) =>
      encode(
        'overlay',
        [input],
        output,
        [
          JSON.stringify(text),
          options?.fontFile && path.basename(options.fontFile),
          options?.position,
        ],
        onProgress,
      ),
    appendEndCard: (input, card, output, options, onProgress) => {
      endCards.push(readFileSync(card));
      return encode(
        'end-card',
        [input],
        output,
        [`${options.durationSeconds}s`],
        onProgress,
      );
    },
    applyColorLut: (input, lut, output, onProgress) =>
      encode(
        'graded',
        [input],
        output,
        [readFileSync(lut, 'utf8')],
        onProgress,
      ),
    cleanupTempFiles: core.cleanupTempFiles.bind(core),
    convertForChannel: async (input, output, target, onProgress) => {
      await encode('channel', [input], output, settings(target), onProgress);
      return output;
    },
    convertToGif: (input, output, options, onProgress) =>
      encode('gif', [input], output, settings(options), onProgress),
    convertToPortrait: (input, output, dimensions, onProgress, framing) =>
      encode(
        'portrait',
        [input],
        output,
        [`${dimensions?.width}x${dimensions?.height}`, framing],
        onProgress,
      ),
    convertVideoToAudio: (input, output, options) =>
      encode('audio', [input], output, settings(options)),
    getTempPath: (type, ingredientId) => {
      const directory = core.getTempPath(type, ingredientId);
      directories.add(directory);
      return directory;
    },
    getVideoMetadata: probe,
    mergeVideos: (inputs, output, options, onProgress) =>
      encode(
        'merge',
        inputs,
        output,
        [options?.muteVideoAudio && 'muted'],
        onProgress,
      ),
    mergeVideosWithMusic: (inputs, output, options, onProgress) =>
      encode(
        'merge',
        inputs,
        output,
        [
          `music=${readFileSync(options?.musicPath ?? '', 'utf8')}`,
          `volume=${options?.musicVolume}`,
          options?.muteVideoAudio && 'muted',
        ],
        onProgress,
      ),
    mergeVideosWithTransitions: (inputs, output, options, onProgress) =>
      encode(
        'merge',
        inputs,
        output,
        [
          `${options?.transition} ${options?.transitionDuration}s`,
          options?.muteVideoAudio && 'muted',
        ],
        onProgress,
      ),
    mirrorVideo: (input, output, onProgress) =>
      encode('mirror', [input], output, [], onProgress),
    probe,
    removeTempDir: core.removeTempDir.bind(core),
    repostVariantVideo: (input, output, options, onProgress) =>
      encode('variant', [input], output, settings(options), onProgress),
    resizeVideo: (input, output, width, height, onProgress) =>
      encode('resize', [input], output, [`${width}x${height}`], onProgress),
    reverseVideo: (input, output, onProgress) =>
      encode('reverse', [input], output, [], onProgress),
    trimVideoToDuration: (input, output, duration, start, onProgress) =>
      encode(
        'trim',
        [input],
        output,
        [`${Number(duration.toFixed(3))}s from ${start ?? 0}s`],
        onProgress,
      ),
  } satisfies Partial<FFmpegService>;

  const signedUrl = (key: string, seconds: number) =>
    `https://signed.test/${encodeURIComponent(key)}?expires=${seconds}`;
  const s3 = {
    deleteFile: async (key) => {
      failIfBroken('delete');
      stored.delete(key);
    },
    downloadFile: async (key, destination) => {
      failIfBroken('download');
      const object = stored.get(key);
      if (!object) throw new Error(`No stored object ${key}`);
      writeFileSync(destination, object.body);
    },
    downloadFromUrl: async (url, destination, maxBytes) => {
      fetched.push({ maxBytes, url });
      failIfBroken('download');
      const signedKey = url.startsWith('https://signed.test/')
        ? decodeURIComponent(new URL(url).pathname.slice(1))
        : undefined;
      const body = signedKey ? stored.get(signedKey)?.body : web.get(url);
      if (!body) throw new Error(`Nothing at ${url}`);
      writeFileSync(destination, body);
    },
    generateRunScopedKey: (scope, keyPath) => `${scope}/${keyPath}`,
    generateS3Key: (type, id) => `ingredients/${type}/${id}`,
    getPresignedDownloadUrlForStoredKey: async (key, seconds = 300) =>
      signedUrl(key, seconds),
    getPublicUrl: (key) => `https://cdn.test/${key}`,
    uploadFile: async (key, file, contentType) => {
      failIfBroken('upload');
      const Key = world.storedAs ?? key;
      stored.set(Key, { body: readFileSync(file), contentType });
      return { ETag: 'etag', Key, Location: `https://cdn.test/${Key}` };
    },
  } satisfies Partial<S3Service>;

  const notify =
    (kind: Notice['kind']) =>
    async (path: string, message: unknown, userId?: string, room?: string) => {
      notices.push({ kind, message, path, room, userId });
    };
  const websocket = {
    emitError: notify('error'),
    emitProgress: notify('progress'),
    emitSuccess: notify('success'),
  } satisfies Partial<WebSocketService>;

  const completionQueue = {
    add: async (_name: string, event: VideoCompletionQueueEvent) => {
      failIfBroken('completion queue');
      completions.push(event);
    },
  } as unknown as Queue<VideoCompletionQueueEvent>;
  const redis = {
    publish: async (channel: string, message: unknown) => {
      published.push({ channel, message });
      return 1;
    },
  } as unknown as RedisService;

  return Object.assign(world, {
    completions,
    /** The end card images as ffmpeg received them. */
    endCards,
    errors,
    /** Makes one outside party fail with this message. */
    fail: (part: Outside, message: string) => failures.set(part, message),
    /** Every address fetched over the web, with the size limit it was given. */
    fetched,
    /** The files a job left in its temp directory. */
    filesLeft: (type: string, ingredientId: string) => {
      try {
        return readdirSync(
          path.join(FILES_TMP_ROOT, type, ingredientId),
        ).sort();
      } catch {
        return [];
      }
    },
    noticesOf: (kind: Notice['kind']) =>
      notices.filter((notice) => notice.kind === kind),
    /** What ffprobe says about a file with this content. */
    probes,
    published,
    removeTempDirectories: () => {
      for (const directory of directories) {
        rmSync(directory, { force: true, recursive: true });
      }
    },
    services: {
      completions: new VideoCompletionPublisherService(completionQueue, logger),
      ffmpeg: ffmpeg as unknown as FFmpegService,
      logger,
      redis,
      s3: s3 as unknown as S3Service,
      websocket: websocket as unknown as WebSocketService,
    },
    store: (key: string, body: Buffer | string) =>
      stored.set(key, { body: Buffer.from(body) }),
    /** Everything in storage, as text. */
    storedFiles: () =>
      Object.fromEntries(
        [...stored].map(([key, { body }]) => [key, body.toString('utf8')]),
      ),
    storedType: (key: string) => stored.get(key)?.contentType,
    web,
  });
}

export type MediaWorld = ReturnType<typeof createMediaWorld>;

let jobCount = 0;

/** A queued video job with its own ingredient, as BullMQ hands it over. */
export function createVideoJob(
  name: VideoJobData['type'],
  params: VideoJobData['params'],
  options: {
    attemptsMade?: number;
    data?: Partial<VideoJobData>;
    id?: string;
  } = {},
): Job<VideoJobData> {
  jobCount += 1;
  const ingredientId = `media-world-${process.pid}-${jobCount}`;
  return {
    attemptsMade: options.attemptsMade ?? 0,
    data: {
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      id: `request-${jobCount}`,
      ingredientId,
      metadata: { websocketUrl: `/videos/${ingredientId}` },
      organizationId: 'org-1',
      params,
      room: 'room-1',
      type: name,
      userId: 'user-1',
      ...options.data,
    },
    id: options.id ?? `job-${jobCount}`,
    name,
    opts: { attempts: 3 },
  } as unknown as Job<VideoJobData>;
}
